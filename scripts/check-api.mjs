// Asks the live database whether every table, link and action the app uses exists.
// Signed out, so it reads nothing: a "permission denied" answer means the thing exists
// and its rules work; "not found" or "no relationship" fails the build.
// Added after the Team screen broke on a missing team_members -> profiles link (26 Nov 2026).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(fileURLToPath(import.meta.url), '..', '..');
const config = readFileSync(join(root, 'web', 'src', 'lib', 'config.ts'), 'utf8');
const url = /SUPABASE_URL = '([^']+)'/.exec(config)[1];
const key = /SUPABASE_KEY = '([^']+)'/.exec(config)[1];
const api = readFileSync(join(root, 'web', 'src', 'lib', 'api.ts'), 'utf8');

// Every API call must use a literal table or function name so this check can inspect it.
const count = (re) => [...api.matchAll(re)].length;
const unread = count(/\.rpc\(/g) - count(/\.rpc\('[a-z0-9_]+'/g) + count(/\bdb\.from\(/g) - count(/\bdb\.from\('[a-z0-9_]+'\)/g);
if (unread) {
  console.error(`${unread} call(s) in api.ts this check cannot read. Name tables and functions in plain quotes, or teach the patterns below.`);
  process.exit(1);
}

const tables = [...new Set([...api.matchAll(/\.from\('([a-z0-9_]+)'\)/g)].map((m) => m[1]))].filter((t) => t !== 'avatars');
const embeds = [...api.matchAll(/\.from\('([a-z0-9_]+)'\)\.select\('([a-z0-9_]+)\(/g)].map((m) => [m[1], m[2]]);
// Every column list the app reads, so a column the database lacks fails here, not on someone's phone.
const selects = [...new Set([...api.matchAll(/\.from\('([a-z0-9_]+)'\)\.select\('([^'*]+)'\)/g)].map((m) => `${m[1]}?select=${m[2]}`))];
// Functions are found by name and input names, so send each call's inputs (as null).
const rpcs = [...new Map([...api.matchAll(/\.rpc\('([a-z0-9_]+)'(?:,\s*\{([^}]*)\})?/g)].map((m) => {
  const args = (m[2] ?? '').split(',').map((a) => a.split(':')[0].trim()).filter(Boolean);
  return [m[1], Object.fromEntries(args.map((a) => [a, null]))];
})).entries()];

const headers = { apikey: key, 'content-type': 'application/json' };
const fails = [];

async function probe(label, res) {
  const body = await res.text();
  let code = '';
  try {
    code = JSON.parse(body).code ?? '';
  } catch {
    /* not json */
  }
  const missing = ['PGRST200', 'PGRST202', 'PGRST205', '42P01', '42883', '42703'].includes(code) || res.status === 404;
  console.log(`${missing ? 'MISSING' : 'ok     '}  ${label}  (${res.status}${code ? ' ' + code : ''})`);
  if (missing) fails.push(label);
}

async function probeFunctionCors(label, res, requestedHeaders) {
  const allowedOrigin = res.headers.get('access-control-allow-origin');
  const allowedMethods = (res.headers.get('access-control-allow-methods') ?? '').toLowerCase().split(/\s*,\s*/);
  const allowedHeaders = (res.headers.get('access-control-allow-headers') ?? '').toLowerCase().split(/\s*,\s*/);
  const missingHeaders = requestedHeaders.filter((header) => !allowedHeaders.includes(header));
  const ok = res.ok && (allowedOrigin === '*' || allowedOrigin === 'https://daily-routine-nine-lovat.vercel.app')
    && allowedMethods.includes('post') && missingHeaders.length === 0;
  console.log(`${ok ? 'ok     ' : 'MISSING'}  ${label}  (${res.status}${missingHeaders.length ? ` missing headers: ${missingHeaders.join(',')}` : ''})`);
  if (!ok) fails.push(label);
}

for (const t of tables) await probe(`table ${t}`, await fetch(`${url}/rest/v1/${t}?select=*&limit=0`, { headers }));
for (const [t, rel] of embeds) await probe(`link ${t} -> ${rel}`, await fetch(`${url}/rest/v1/${t}?select=${rel}(*)&limit=0`, { headers }));
for (const s of selects) await probe(`columns ${s}`, await fetch(`${url}/rest/v1/${s}&limit=0`, { headers }));
for (const [fn, args] of rpcs) await probe(`action ${fn}`, await fetch(`${url}/rest/v1/rpc/${fn}`, { method: 'POST', headers, body: JSON.stringify(args) }));
// The reminder sender runs with service_role and does not use api.ts, but this
// column must exist before its updated Edge Function can deploy successfully.
await probe('columns task_reminder_deliveries?select=message_key', await fetch(
  `${url}/rest/v1/task_reminder_deliveries?select=message_key&limit=0`, { headers },
));
await probe('columns task_reminder_deliveries?select=sent_at,rewarded_at', await fetch(
  `${url}/rest/v1/task_reminder_deliveries?select=sent_at,rewarded_at&limit=0`, { headers },
));
await probe('table task_reminder_activity_states', await fetch(
  `${url}/rest/v1/task_reminder_activity_states?select=subscription_id&limit=0`, { headers },
));
await probe('table team_notification_push_deliveries', await fetch(
  `${url}/rest/v1/team_notification_push_deliveries?select=notification_id,subscription_id,sent_at&limit=0`, { headers },
));
await probe('columns task_reminder_subscriptions?select=task_reminders_enabled,team_activity_enabled,team_activity_enabled_at', await fetch(
  `${url}/rest/v1/task_reminder_subscriptions?select=task_reminders_enabled,team_activity_enabled,team_activity_enabled_at&limit=0`, { headers },
));
await probe('action claim_team_notification_push', await fetch(
  `${url}/rest/v1/rpc/claim_team_notification_push`, {
    method: 'POST', headers,
    body: JSON.stringify({ p_notification_id: null, p_subscription_id: null }),
  },
));
await probe('action pending_team_notifications_for_push', await fetch(
  `${url}/rest/v1/rpc/pending_team_notifications_for_push`, {
    method: 'POST', headers,
    body: JSON.stringify({ p_subscription_id: null }),
  },
));
await probe('table task_reminder_test_cooldowns', await fetch(
  `${url}/rest/v1/task_reminder_test_cooldowns?select=subscription_id&limit=0`, { headers },
));
await probe('table task_reminder_activity_states', await fetch(
  `${url}/rest/v1/task_reminder_activity_states?select=subscription_id&limit=0`, { headers },
));
await probe('action claim_task_reminder_test', await fetch(
  `${url}/rest/v1/rpc/claim_task_reminder_test`, { method: 'POST', headers, body: JSON.stringify({ p_subscription_id: null }) },
));
await probe('action claim_task_reminder_activity_change', await fetch(
  `${url}/rest/v1/rpc/claim_task_reminder_activity_change`, {
    method: 'POST', headers,
    body: JSON.stringify({ p_subscription_id: null, p_local_date: null, p_activity_key: null, p_suppress: false }),
  },
));
await probe('action claim_task_reminder_activity_change', await fetch(
  `${url}/rest/v1/rpc/claim_task_reminder_activity_change`, {
    method: 'POST', headers,
    body: JSON.stringify({ p_subscription_id: null, p_local_date: null, p_activity_key: null, p_suppress: false }),
  },
));
await probe('function send-task-reminder-test', await fetch(
  `${url}/functions/v1/send-task-reminder-test`, {
    method: 'POST',
    headers: { ...headers, authorization: `Bearer ${key}` },
    body: '{}',
  },
));
await probe('function send-task-reminders', await fetch(
  `${url}/functions/v1/send-task-reminders`, {
    method: 'POST',
    headers: { ...headers, authorization: `Bearer ${key}` },
    body: '{}',
  },
));
const testCorsHeaders = ['authorization', 'apikey', 'content-type', 'x-client-info'];
await probeFunctionCors('CORS preflight send-task-reminder-test', await fetch(
  `${url}/functions/v1/send-task-reminder-test`, {
    method: 'OPTIONS',
    headers: {
      Origin: 'https://daily-routine-nine-lovat.vercel.app',
      'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers': testCorsHeaders.join(','),
    },
  },
), testCorsHeaders);

if (fails.length) {
  console.error(`\n${fails.length} missing in the live Supabase deployment: ${fails.join(', ')}. Deploy the required schema and Edge Function changes before merging.`);
  process.exit(1);
}
console.log(`\napi ok: ${tables.length} tables, ${embeds.length} links, ${selects.length} column lists, ${rpcs.length + 2} actions, 15 reminder-function checks`);
