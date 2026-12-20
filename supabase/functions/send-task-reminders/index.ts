import { createClient } from 'npm:@supabase/supabase-js@2';
import webpush from 'npm:web-push@3.6.7';
import { createTaskReminder, type ReminderTask } from '../_shared/task-reminder-copy.ts';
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

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
});

async function isAuthorizedCronRequest(request: Request, secret: string): Promise<boolean> {
  const timestamp = request.headers.get('x-task-reminder-timestamp');
  const signature = request.headers.get('x-task-reminder-signature');
  if (!timestamp || !signature || !/^\d+$/.test(timestamp) || !/^[0-9a-f]{64}$/.test(signature)) return false;
  const issuedAt = Number(timestamp);
  const now = Math.floor(Date.now() / 1000);
  if (!Number.isSafeInteger(issuedAt) || issuedAt > now + 60 || now - issuedAt > 300) return false;

  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const digest = new Uint8Array(await crypto.subtle.sign(
    'HMAC',
    key,
    new TextEncoder().encode(`${timestamp}.send-task-reminders`),
  ));
  const expected = [...digest].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  const actualBytes = new TextEncoder().encode(signature);
  const expectedBytes = new TextEncoder().encode(expected);
  let difference = 0;
  for (let index = 0; index < actualBytes.length; index++) difference |= actualBytes[index] ^ expectedBytes[index];
  return difference === 0;
}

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
  const cronSecret = Deno.env.get('TASK_REMINDER_CRON_SECRET');
  const subject = Deno.env.get('VAPID_SUBJECT') ?? 'mailto:admin@example.com';
  if (!supabaseUrl || !serviceKey || !publicKey || !privateKey || !cronSecret) return json({ error: 'Push service is not configured' }, 500);
  if (!(await isAuthorizedCronRequest(request, cronSecret))) return json({ error: 'Unauthorized' }, 401);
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

      const historySince = new Date(now.getTime() - 15 * 24 * 60 * 60_000).toISOString();
      const { data: recentMessages, error: historyError } = await db.from('task_reminder_deliveries')
        .select('message_key')
        .eq('subscription_id', context.subscription.id)
        .not('message_key', 'is', null)
        .gte('created_at', historySince)
        .order('created_at', { ascending: false })
        .limit(200);
      if (historyError) {
        await db.from('task_reminder_deliveries').delete().eq('id', claim[0].id);
        return json({ error: historyError.message }, 500);
      }
      const reminder = createTaskReminder({
        userId: context.subscription.user_id,
        localDate: context.date,
        blockId: block.id,
        blockName: block.name,
        tasks: pendingTasks,
        recentMessageKeys: (recentMessages ?? []).flatMap((message) => message.message_key ? [message.message_key] : []),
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
