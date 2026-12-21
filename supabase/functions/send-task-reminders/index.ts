import { createClient } from 'npm:@supabase/supabase-js@2';
import webpush from 'npm:web-push@3.6.7';
import { createTaskReminder, findNextReminderActivity, reminderActivityKey, type ReminderActivityTask, type ReminderDeliveryHistory, type ReminderMessageKey, type ReminderTask } from '../_shared/task-reminder-copy.ts';
import { vapidKeyPairMatches } from '../_shared/vapid.ts';

type ReminderSubscription = {
  id: string;
  user_id: string;
  subscription: PushSubscriptionJSON;
  timezone: string;
  task_reminders_enabled: boolean;
  team_activity_enabled: boolean;
  team_activity_enabled_at: string | null;
};
type TeamNotificationRow = {
  notification_id: string;
  kind: 'post' | 'tag' | 'reply';
  post_id: string;
  actor_name: string;
  post_body: string;
  parent_id: string | null;
};
type DayRow = { id: string; user_id: string; date: string };
type DayBlock = { id: string; day_id: string; user_id: string; name: string; starts: string; ends: string; position: number };
type TaskRow = ReminderTask & { id: string; day_block_id: string; position: number };
type ReminderDeliveryRow = {
  message_key: ReminderMessageKey | null;
  created_at: string;
  sent_at: string | null;
  rewarded_at: string | null;
};
type ActivityStateRow = { last_message_key: ReminderMessageKey | null; last_message_sent_at: string | null };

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
    .select('id,user_id,subscription,timezone,task_reminders_enabled,team_activity_enabled,team_activity_enabled_at');
  if (subscriptionError) return json({ error: subscriptionError.message }, 500);
  if (!subscriptions?.length) return json({ sent: 0, checked: 0 });

  const now = new Date();
  let sent = 0;
  for (const subscription of subscriptions as ReminderSubscription[]) {
    if (!subscription.team_activity_enabled || !subscription.team_activity_enabled_at) continue;
    const { data: notifications, error: notificationError } = await db
      .rpc('pending_team_notifications_for_push', { p_subscription_id: subscription.id });
    if (notificationError) return json({ error: notificationError.message }, 500);

    for (const row of (notifications ?? []) as unknown as TeamNotificationRow[]) {
      const { data: claimed, error: claimError } = await db.rpc('claim_team_notification_push', {
        p_notification_id: row.notification_id,
        p_subscription_id: subscription.id,
      });
      if (claimError) return json({ error: claimError.message }, 500);
      if (!claimed) continue;

      const actorName = row.actor_name || 'A teammate';
      const activity = row.kind === 'tag'
        ? `${actorName} tagged you`
        : row.kind === 'reply'
          ? `${actorName} replied to your line`
          : `${actorName} posted to the Board`;
      const excerpt = row.post_body.replace(/\s+/g, ' ').trim().slice(0, 140);
      const body = excerpt ? `${activity}: ${excerpt}` : activity;
      const postId = row.kind === 'reply' && row.parent_id ? row.parent_id : row.post_id;
      try {
        await webpush.sendNotification(subscription.subscription, JSON.stringify({
          title: 'Simulation Routine',
          body,
          tag: `team-activity:${row.notification_id}`,
          url: `/#/team/board/${postId}`,
        }), { TTL: 86_400, urgency: 'normal' });
        const { error: sentAtError } = await db.from('team_notification_push_deliveries')
          .update({ sent_at: new Date().toISOString() })
          .eq('notification_id', row.notification_id)
          .eq('subscription_id', subscription.id);
        if (sentAtError) console.error('Team activity push sent but delivery tracking failed', sentAtError.message);
        sent++;
      } catch (error) {
        const statusCode = (error as { statusCode?: number }).statusCode;
        if (statusCode === 404 || statusCode === 410) {
          await db.from('task_reminder_subscriptions').delete().eq('id', subscription.id);
        } else {
          await db.from('team_notification_push_deliveries')
            .delete()
            .eq('notification_id', row.notification_id)
            .eq('subscription_id', subscription.id);
        }
        console.error('Team activity push failed', statusCode ?? 'unknown status');
      }
    }
  }

  const taskSubscriptions = (subscriptions as ReminderSubscription[]).filter((subscription) => subscription.task_reminders_enabled);
  if (!taskSubscriptions.length) return json({ sent, checked: subscriptions.length });
  const previousMinute = new Date(now.getTime() - 60_000);
  const currentContexts = taskSubscriptions.flatMap((subscription) => {
    try {
      return [{ subscription, ...localParts(subscription.timezone, now) }];
    } catch {
      return [];
    }
  });
  const contexts = taskSubscriptions.flatMap((subscription) => {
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
  if (!dayIds.length) return json({ sent, checked: subscriptions.length });
  const [blockResult, taskResult] = await Promise.all([
    db.from('day_blocks').select('id,day_id,user_id,name,starts,ends,position').in('day_id', dayIds),
    db.from('tasks').select('id,day_block_id,text,status,position').in('day_id', dayIds).neq('status', 'done'),
  ]);
  if (blockResult.error) return json({ error: blockResult.error.message }, 500);
  if (taskResult.error) return json({ error: taskResult.error.message }, 500);

  const dayById = new Map([...dayByPair.values()].map((day) => [day.id, day]));
  const tasksByBlock = new Map<string, ReminderActivityTask[]>();
  for (const task of taskResult.data as TaskRow[]) {
    const activityTask: ReminderActivityTask = {
      id: task.id,
      dayBlockId: task.day_block_id,
      text: task.text,
      status: task.status,
      position: task.position,
    };
    tasksByBlock.set(task.day_block_id, [...(tasksByBlock.get(task.day_block_id) ?? []), activityTask]);
  }
  const blocks = blockResult.data as DayBlock[];

  const historyByUser = new Map<string, ReminderDeliveryHistory[]>();
  const historySince = new Date(now.getTime() - 90 * 24 * 60 * 60_000).toISOString();
  async function recentDeliveriesForUser(userId: string): Promise<{ history: ReminderDeliveryHistory[]; error: string | null }> {
    if (historyByUser.has(userId)) return { history: historyByUser.get(userId) ?? [], error: null };
    const userSubscriptionIds = taskSubscriptions
      .filter((subscription) => subscription.user_id === userId)
      .map((subscription) => subscription.id);
    const [deliveryResult, activityResult] = await Promise.all([
      db.from('task_reminder_deliveries')
        .select('message_key,created_at,sent_at,rewarded_at')
        .in('subscription_id', userSubscriptionIds)
        .not('message_key', 'is', null)
        .gte('created_at', historySince)
        .order('created_at', { ascending: false })
        .limit(500),
      db.from('task_reminder_activity_states')
        .select('last_message_key,last_message_sent_at')
        .in('subscription_id', userSubscriptionIds)
        .not('last_message_key', 'is', null)
        .gte('last_message_sent_at', historySince),
    ]);
    if (deliveryResult.error) return { history: [], error: deliveryResult.error.message };
    if (activityResult.error) return { history: [], error: activityResult.error.message };
    const history = ((deliveryResult.data ?? []) as ReminderDeliveryRow[]).flatMap((delivery) => delivery.message_key ? [{
      messageKey: delivery.message_key,
      createdAt: delivery.created_at,
      sentAt: delivery.sent_at,
      rewardedAt: delivery.rewarded_at,
    }] : []);
    history.push(...((activityResult.data ?? []) as ActivityStateRow[]).flatMap((activity) =>
      activity.last_message_key && activity.last_message_sent_at ? [{
        messageKey: activity.last_message_key,
        createdAt: activity.last_message_sent_at,
        sentAt: activity.last_message_sent_at,
        rewardedAt: null,
        countsAsOutcome: false,
      }] : []));
    historyByUser.set(userId, history);
    return { history, error: null };
  }

  for (const context of currentContexts) {
    const day = dayByPair.get(`${context.subscription.user_id}:${context.date}`);
    if (!day) continue;
    const dayBlocks = blocks.filter((block) => block.day_id === day.id);
    const activities = dayBlocks.map((block) => ({
      id: block.id,
      name: block.name,
      starts: block.starts,
      ends: block.ends,
      position: block.position,
    }));
    const dayTasks = dayBlocks.flatMap((block) => tasksByBlock.get(block.id) ?? []);
    const nextActivity = findNextReminderActivity(activities, dayTasks, context.minute);
    const activityKey = nextActivity ? reminderActivityKey(nextActivity) : null;
    const startsNow = !!nextActivity && nextActivity.block.starts.slice(0, 5) === context.minute;
    const { data: shouldNotify, error: stateError } = await db.rpc('claim_task_reminder_activity_change', {
      p_subscription_id: context.subscription.id,
      p_local_date: context.date,
      p_activity_key: activityKey,
      p_suppress: startsNow,
    });
    if (stateError) return json({ error: stateError.message }, 500);
    if (!shouldNotify || !nextActivity || !activityKey) continue;

    const historyResult = await recentDeliveriesForUser(context.subscription.user_id);
    if (historyResult.error) return json({ error: historyResult.error }, 500);
    const reminder = createTaskReminder({
      userId: context.subscription.user_id,
      localDate: context.date,
      blockId: nextActivity.block.id,
      blockName: nextActivity.block.name,
      tasks: nextActivity.tasks,
      recentDeliveries: historyResult.history,
      now: now.toISOString(),
    });
    if (!reminder) continue;
    try {
      await webpush.sendNotification(context.subscription.subscription, JSON.stringify({
        title: 'Simulation Routine',
        body: `Next up: ${nextActivity.block.name}. ${reminder.body}`,
        tag: `task-reminder-update:${context.date}:${activityKey}`,
        url: `/#/day/${context.date}`,
      }), { TTL: 3600, urgency: 'normal' });
      const sentAt = new Date().toISOString();
      const { error: messageStateError } = await db.from('task_reminder_activity_states')
        .update({ last_message_key: reminder.messageKey, last_message_sent_at: sentAt })
        .eq('subscription_id', context.subscription.id);
      if (messageStateError) console.error('Next-activity push sent but message history failed', messageStateError.message);
      historyResult.history.push({ messageKey: reminder.messageKey, createdAt: sentAt, sentAt, rewardedAt: null, countsAsOutcome: false });
      sent++;
    } catch (error) {
      const statusCode = (error as { statusCode?: number }).statusCode;
      if (statusCode === 404 || statusCode === 410) {
        await db.from('task_reminder_subscriptions').delete().eq('id', context.subscription.id);
      } else {
        await db.from('task_reminder_activity_states')
          .update({ notified_activity_key: null, last_notified_at: null })
          .eq('subscription_id', context.subscription.id)
          .eq('observed_activity_key', activityKey);
      }
      console.error('Next-activity push failed', statusCode ?? 'unknown status');
    }
  }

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

      const historyResult = await recentDeliveriesForUser(context.subscription.user_id);
      if (historyResult.error) {
        await db.from('task_reminder_deliveries').delete().eq('id', claim[0].id);
        return json({ error: historyResult.error }, 500);
      }
      const reminder = createTaskReminder({
        userId: context.subscription.user_id,
        localDate: context.date,
        blockId: block.id,
        blockName: block.name,
        tasks: pendingTasks,
        recentDeliveries: historyResult.history,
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
        title: 'Simulation Routine',
        body: `${reminder.title}. ${reminder.body}`,
        tag: `task-reminder:${context.date}:${block.id}`,
        url: `/#/day/${context.date}`,
      });
      try {
        await webpush.sendNotification(context.subscription.subscription, payload, { TTL: 3600, urgency: 'normal' });
        const sentAt = new Date().toISOString();
        const { error: sentAtError } = await db.from('task_reminder_deliveries')
          .update({ sent_at: sentAt }).eq('id', claim[0].id);
        if (sentAtError) console.error('Task reminder sent but outcome tracking failed', sentAtError.message);
        historyResult.history.push({ messageKey: reminder.messageKey, createdAt: sentAt, sentAt, rewardedAt: null });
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
