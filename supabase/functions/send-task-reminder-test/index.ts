import { createClient } from 'npm:@supabase/supabase-js@2';
import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors';
import webpush from 'npm:web-push@3.6.7';
import { vapidKeyPairMatches } from '../_shared/vapid.ts';

type WebPushSubscription = {
  endpoint: string;
  keys: { p256dh: string; auth: string };
};

type ReminderSubscription = {
  id: string;
  user_id: string;
  subscription: WebPushSubscription;
};

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { ...corsHeaders, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
});

function isWebPushSubscription(value: unknown): value is WebPushSubscription {
  if (!value || typeof value !== 'object') return false;
  const subscription = value as Partial<WebPushSubscription>;
  return typeof subscription.endpoint === 'string'
    && typeof subscription.keys?.p256dh === 'string'
    && typeof subscription.keys?.auth === 'string';
}

function safeProviderReason(error: unknown): string {
  const body = (error as { body?: unknown } | null)?.body;
  if (typeof body !== 'string') return '';
  return body
    .replace(/https?:\/\/[^\s"'<>]+/gi, '[url]')
    .replace(/\b[A-Za-z0-9_=-]{40,}\b/g, '[redacted]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 240);
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const publicKey = Deno.env.get('VAPID_PUBLIC_KEY');
  const privateKey = Deno.env.get('VAPID_PRIVATE_KEY');
  const subject = Deno.env.get('VAPID_SUBJECT') ?? 'mailto:admin@example.com';
  if (!supabaseUrl || !anonKey || !serviceKey || !publicKey || !privateKey) {
    return json({ error: 'Push service is not configured' }, 500);
  }

  const token = /^Bearer\s+(.+)$/i.exec(request.headers.get('authorization') ?? '')?.[1];
  if (!token) return json({ error: 'Sign in to test task reminders' }, 401);

  let endpoint = '';
  try {
    const body = await request.json();
    endpoint = typeof body?.endpoint === 'string' ? body.endpoint : '';
    if (!endpoint || endpoint.length > 2048 || new URL(endpoint).protocol !== 'https:') {
      return json({ error: 'This device does not have a valid push subscription' }, 400);
    }
  } catch {
    return json({ error: 'Invalid test request' }, 400);
  }

  const authClient = createClient(supabaseUrl, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: userData, error: authError } = await authClient.auth.getUser(token);
  if (authError || !userData.user) return json({ error: 'Sign in again, then try the test' }, 401);

  const db = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: subscription, error: subscriptionError } = await db
    .from('task_reminder_subscriptions')
    .select('id,user_id,subscription')
    .eq('user_id', userData.user.id)
    .eq('endpoint', endpoint)
    .maybeSingle();
  if (subscriptionError) return json({ error: 'Could not find this device reminder subscription' }, 500);
  if (!subscription) return json({ error: 'Turn on task reminders on this device first' }, 404);
  if (!isWebPushSubscription(subscription.subscription)) {
    return json({ error: 'This device subscription is incomplete. Turn reminders off and on again.' }, 409);
  }
  if (!(await vapidKeyPairMatches(publicKey, privateKey))) {
    console.error('Task reminder VAPID public and private keys do not match');
    return json({ error: 'Task reminder push service is misconfigured. Contact an admin.' }, 500);
  }

  const { data: claimed, error: cooldownError } = await db.rpc('claim_task_reminder_test', {
    p_subscription_id: subscription.id,
  });
  if (cooldownError) return json({ error: 'Task reminder testing is not deployed yet. Apply the test reminder migration, then try again.' }, 503);
  if (!claimed) return json({ error: 'Wait one minute before sending another test notification' }, 429);

  webpush.setVapidDetails(subject, publicKey, privateKey);
  try {
    await webpush.sendNotification(subscription.subscription, JSON.stringify({
      title: 'Simulation Routine',
      body: 'Task reminders are working on this device.',
      tag: `task-reminder-test:${crypto.randomUUID()}`,
      url: '/#/me',
    }), { TTL: 60, urgency: 'low' });
    return json({ sent: true });
  } catch (error) {
    const statusCode = (error as { statusCode?: number }).statusCode;
    console.error('Task reminder test push failed', statusCode ?? 'unknown status', safeProviderReason(error));
    if (statusCode === 404 || statusCode === 410) {
      await db.from('task_reminder_subscriptions').delete().eq('id', subscription.id);
      return json({ error: 'This device subscription expired. Turn reminders off and on again.' }, 410);
    }
    const { error: cooldownReleaseError } = await db
      .from('task_reminder_test_cooldowns')
      .delete()
      .eq('subscription_id', subscription.id);
    if (cooldownReleaseError) console.error('Could not release failed task reminder test cooldown');
    if (statusCode === 401 || statusCode === 403) {
      return json({ error: 'The push service rejected this device subscription. Turn task reminders off, then on again to refresh it.' }, 409);
    }
    return json({ error: 'The test push could not be delivered. Check the VAPID settings and try again.' }, 502);
  }
});
