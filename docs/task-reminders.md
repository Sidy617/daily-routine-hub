# Task reminder push setup

Task reminders are opt-in and device-specific. Vercel hosts the web app and service worker. Supabase stores browser subscriptions, checks each user's local block schedule every minute, and sends the push. The service worker displays it and opens the matching day when tapped.

Reminders follow the user's planned block times in that device's time zone. A block is eligible only when it has unfinished tasks, and at most one reminder is sent per device, block, and day. The message includes up to three task names. Four short copy styles are selected with an adaptive UCB policy: it explores styles with little outcome data, favors styles followed by task completion, and discounts styles shown recently so copy can regain novelty. A task completed in the notified block within two hours counts as a positive outcome. This is a small per-user adaptation for this app, not Duolingo's published Recovering Difference Softmax system or a causal experiment; it needs real reminder history before its selections can learn.

The scheduler rereads the current day every minute and selects the active unfinished block, or the nearest upcoming block if the current one has no unfinished tasks. A change to that next activity (block timing/name or its unfinished task list) sends one update push on the next scheduler run. Changes made within five minutes are coalesced to the latest activity. The ordinary block-start reminder still sends at its scheduled time.

## Vercel web app

The public VAPID key is defined in `web/src/lib/config.ts`, so Vercel does not need a `VITE_VAPID_PUBLIC_KEY` environment variable. This key is public by design. The VAPID private key must never be added to the frontend or committed. Push the code to the Vercel-connected GitHub branch to build the frontend. The `vercel.json` header keeps `/service-worker.js` fresh.

## Supabase backend

1. Apply all task reminder migrations to the production Supabase project, in timestamp order:
   - `supabase/migrations/20261219000000_task_reminders.sql`
   - `supabase/migrations/20261220000000_task_reminder_copy_rotation.sql`
   - `supabase/migrations/20261221000000_task_reminder_test_cooldown.sql`
   - `supabase/migrations/20261222000000_task_reminder_adaptive_feedback.sql`
   - `supabase/migrations/20261223000000_task_reminder_next_activity.sql`
2. In Supabase Edge Function secrets, set `VAPID_PUBLIC_KEY` to the exact public key in `web/src/lib/config.ts`, `VAPID_PRIVATE_KEY` to the matching private key from the ignored `.env.push.local`, and `VAPID_SUBJECT` to a real operator contact such as `mailto:you@example.com`.

   Or, after replacing the example `VAPID_SUBJECT` in `.env.push.local`, set the file's values with the CLI:

   ```powershell
   supabase secrets set --env-file .env.push.local
   ```

   Supabase provides `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` to Edge Functions. Keep the service-role key and VAPID private key in Supabase secrets or Vault, never in the web app, Vercel frontend variables, or source control.

3. Deploy both Edge Functions in the Supabase Dashboard. Open **Edge Functions** in the same project used by `web/src/lib/config.ts`. Create `send-task-reminder-test` through the editor if it is missing, using `supabase/functions/send-task-reminder-test/index.ts`; update the existing `send-task-reminders` function from `supabase/functions/send-task-reminders/index.ts`. Deploy each function and confirm the exact slugs appear in the Functions list. Keep user JWT verification enabled for the test sender.

4. In the Supabase Dashboard, enable `pg_cron`, `pg_net` and `vault`. Store the project URL and service-role key in Vault:

   ```sql
   select vault.create_secret('https://YOUR_PROJECT_REF.supabase.co', 'task_reminder_project_url');
   select vault.create_secret('YOUR_SERVICE_ROLE_KEY', 'task_reminder_service_key');
   ```

5. Schedule the Edge Function every minute:

   ```sql
   select cron.schedule(
     'send-task-reminders-every-minute',
     '* * * * *',
     $$
       select net.http_post(
         url := (select decrypted_secret from vault.decrypted_secrets where name = 'task_reminder_project_url') || '/functions/v1/send-task-reminders',
         headers := jsonb_build_object(
           'Content-Type', 'application/json',
           'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'task_reminder_service_key')
         ),
         body := '{}'::jsonb
       );
     $$
   );
   ```

   Check `cron.job_run_details` and Edge Function logs. Remove the job with `select cron.unschedule('send-task-reminders-every-minute');`.

## Test

Automated reminder logic tests are included in `npm test`. They cover skipping completed/empty blocks, choosing the active or next unfinished block, task-specific copy, truncation, novelty recovery, and adaptation toward message styles followed by task completion. Apply both new reminder migrations before deploying the Edge Function. Historical sends from before the adaptive feedback migration remain usable for novelty, but only sends with `sent_at` can count as outcomes.

For an immediate push test, first run `npm run check`. In **Me → Reminders**, enable notifications on the device, then tap **Send test notification**. It sends a real push through Supabase to that device and can be used once per minute. The function's browser `OPTIONS` preflight must return 2xx and allow `POST`, `authorization`, `apikey`, `content-type`, and `x-client-info`. For a scheduled test, add a temporary block starting at the next quarter-hour with an unfinished task and save it. The routine editor updates today's open day. Keep the browser open and wait up to two minutes after the block starts; the notification should name the block and include the unfinished task. Mark every task in another test block complete before its start time; no notification should arrive for that block. Remove temporary blocks after testing. For a background test, repeat with the browser closed. On iPhone or iPad, install the Vercel site from Safari's **Add to Home Screen** before enabling notifications.
