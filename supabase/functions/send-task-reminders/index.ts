import { createClient } from 'npm:@supabase/supabase-js@2';
import webpush from 'npm:web-push@3.6.7';
import { createTaskReminder, type ReminderDeliveryHistory, type ReminderMessageKey, type ReminderTask } from '../_shared/task-reminder-copy.ts';
import { vapidKeyPairMatches } from '../_shared/vapid.ts';

type ReminderSubscription = {
  id: string;
  user_id: string;
  subscription: PushSubscriptionJSON;
  timezone: string;
};
type DayRow = { id: string; user_id: string; date: string };
type DayBlock = { id: string; day_id: string; user_id: string; name: string; starts: string };
type TaskRow = ReminderTask & { day_block_id: string };
type ReminderDeliveryRow = {
  message_key: ReminderMessageKey | null;
  created_at: string;
  sent_at: string | null;
  rewarded_at: string | null;
};

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
});

function localParts(timezone: string, date: Date) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(date);
  const value = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  return { date: `${value('year')}-${value('month')}-${value('day')}`, minute: `${value('hour')}:${value('minute')}` };
}

Deno.serve(async (request) => {
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const publicKey = Deno.env.get('VAPID_PUBLIC_KEY');
  const privateKey = Deno.env.get('VAPID_PRIVATE_KEY');
  const subject = Deno.env.get('VAPID_SUBJECT') ?? 'mailto:admin@example.com';
  if (!supabaseUrl || !serviceKey || !publicKey || !privateKey) return json({ error: 'Push service is not configured' }, 500);
  if (request.headers.get('authorization') !== `Bearer ${serviceKey}`) return json({ error: 'Unauthorized' }, 401);
  if (!(await vapidKeyPairMatches(publicKey, privateKey))) {
    console.error('Task reminder VAPID public and private keys do not match');
    return json({ error: 'Push service VAPID keys are invalid' }, 500);
  }

  webpush.setVapidDetails(subject, publicKey, privateKey);
  const db = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: subscriptions, error: subscriptionError } = await db
    .from('task_reminder_subscriptions')
    .select('id,user_id,subscription,timezone');
  if (subscriptionError) return json({ error: subscriptionError.message }, 500);
  if (!subscriptions?.length) return json({ sent: 0, checked: 0 });

  const now = new Date();
  const previousMinute = new Date(now.getTime() - 60_000);
  const contexts = (subscriptions as ReminderSubscription[]).flatMap((subscription) => {
    try {
      return [now, previousMinute].map((clock) => ({ subscription, ...localParts(subscription.timezone, clock) }));
    } catch {
      return [];
    }
  });
  const pairs = new Map<string, { user_id: string; date: string }>();
  for (const context of contexts) pairs.set(`${context.subscription.user_id}:${context.date}`, { user_id: context.subscription.user_id, date: context.date });
  const users = [...new Set([...pairs.values()].map((pair) => pair.user_id))];
  const dates = [...new Set([...pairs.values()].map((pair) => pair.date))];

  const { data: existingDays, error: daysError } = await db
    .from('days').select('id,user_id,date').in('user_id', users).in('date', dates);
  if (daysError) return json({ error: daysError.message }, 500);
  const dayByPair = new Map((existingDays as DayRow[]).map((day) => [`${day.user_id}:${day.date}`, day]));
  for (const pair of pairs.values()) {
    if (dayByPair.has(`${pair.user_id}:${pair.date}`)) continue;
    const { data: id, error } = await db.rpc('open_day_for_reminders', { p_user_id: pair.user_id, p_date: pair.date });
    if (error) return json({ error: error.message }, 500);
    if (id) dayByPair.set(`${pair.user_id}:${pair.date}`, { id, ...pair });
  }

  const dayIds = [...new Set([...dayByPair.values()].map((day) => day.id))];
  if (!dayIds.length) return json({ sent: 0, checked: subscriptions.length });
  const [blockResult, taskResult] = await Promise.all([
    db.from('day_blocks').select('id,day_id,user_id,name,starts').in('day_id', dayIds),
    db.from('tasks').select('day_block_id,text,status').in('day_id', dayIds).neq('status', 'done'),
  ]);
  if (blockResult.error) return json({ error: blockResult.error.message }, 500);
  if (taskResult.error) return json({ error: taskResult.error.message }, 500);

  const dayById = new Map([...dayByPair.values()].map((day) => [day.id, day]));
  const tasksByBlock = new Map<string, TaskRow[]>();
  for (const task of taskResult.data as TaskRow[]) tasksByBlock.set(task.day_block_id, [...(tasksByBlock.get(task.day_block_id) ?? []), task]);
  const blocks = blockResult.data as DayBlock[];

  let sent = 0;
  const historyByUser = new Map<string, ReminderDeliveryHistory[]>();
  const historySince = new Date(now.getTime() - 90 * 24 * 60 * 60_000).toISOString();
  for (const context of contexts) {
    const day = dayByPair.get(`${context.subscription.user_id}:${context.date}`);
    if (!day) continue;
    const due = blocks.filter((block) => block.day_id === day.id && block.starts.slice(0, 5) === context.minute);
    for (const block of due) {
      const pendingTasks = tasksByBlock.get(block.id) ?? [];
      if (!pendingTasks.some((task) => task.status !== 'done' && task.text.trim())) continue;

      const { data: claim, error: claimError } = await db.from('task_reminder_deliveries')
        .upsert({ subscription_id: context.subscription.id, day_block_id: block.id, local_date: context.date }, {
          onConflict: 'subscription_id,day_block_id,local_date', ignoreDuplicates: true,
        }).select('id');
      if (claimError) return json({ error: claimError.message }, 500);
      if (!claim?.length) continue;

      let recentDeliveries = historyByUser.get(context.subscription.user_id);
      if (!recentDeliveries) {
        const userSubscriptionIds = (subscriptions as ReminderSubscription[])
          .filter((subscription) => subscription.user_id === context.subscription.user_id)
          .map((subscription) => subscription.id);
        const { data: deliveryRows, error: historyError } = await db.from('task_reminder_deliveries')
          .select('message_key,created_at,sent_at,rewarded_at')
          .in('subscription_id', userSubscriptionIds)
          .not('message_key', 'is', null)
          .gte('created_at', historySince)
          .order('created_at', { ascending: false })
          .limit(500);
        if (historyError) {
          await db.from('task_reminder_deliveries').delete().eq('id', claim[0].id);
          return json({ error: historyError.message }, 500);
        }
        recentDeliveries = ((deliveryRows ?? []) as ReminderDeliveryRow[]).flatMap((delivery) => delivery.message_key ? [{
          messageKey: delivery.message_key,
          createdAt: delivery.created_at,
          sentAt: delivery.sent_at,
          rewardedAt: delivery.rewarded_at,
        }] : []);
        historyByUser.set(context.subscription.user_id, recentDeliveries);
      }
      const reminder = createTaskReminder({
        userId: context.subscription.user_id,
        localDate: context.date,
        blockId: block.id,
        blockName: block.name,
        tasks: pendingTasks,
        recentDeliveries,
        now: now.toISOString(),
      });
      if (!reminder) {
        await db.from('task_reminder_deliveries').delete().eq('id', claim[0].id);
        continue;
      }
      const { error: messageUpdateError } = await db.from('task_reminder_deliveries')
        .update({ message_key: reminder.messageKey }).eq('id', claim[0].id);
      if (messageUpdateError) {
        await db.from('task_reminder_deliveries').delete().eq('id', claim[0].id);
        return json({ error: messageUpdateError.message }, 500);
      }

      const payload = JSON.stringify({
        title: reminder.title,
        body: reminder.body,
        tag: `task-reminder:${context.date}:${block.id}`,
        url: `/#/day/${context.date}`,
      });
      try {
        await webpush.sendNotification(context.subscription.subscription, payload, { TTL: 3600, urgency: 'normal' });
        const sentAt = new Date().toISOString();
        const { error: sentAtError } = await db.from('task_reminder_deliveries')
          .update({ sent_at: sentAt }).eq('id', claim[0].id);
        if (sentAtError) console.error('Task reminder sent but outcome tracking failed', sentAtError.message);
        recentDeliveries.push({ messageKey: reminder.messageKey, createdAt: sentAt, sentAt, rewardedAt: null });
        sent++;
      } catch (error) {
        const statusCode = (error as { statusCode?: number }).statusCode;
        if (statusCode === 404 || statusCode === 410) {
          await db.from('task_reminder_subscriptions').delete().eq('id', context.subscription.id);
        }
        await db.from('task_reminder_deliveries').delete()
          .eq('subscription_id', context.subscription.id).eq('day_block_id', block.id).eq('local_date', context.date);
        console.error('Task reminder push failed', statusCode ?? 'unknown status');
      }
    }
  }
  return json({ sent, checked: subscriptions.length });
});
