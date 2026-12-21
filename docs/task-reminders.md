# Task reminder push setup

Task reminders are opt-in and device-specific. Vercel hosts the web app and service worker. Supabase stores browser subscriptions, checks each user's local block schedule every minute, and sends the push. The service worker displays it and opens the matching day when tapped.

Reminders follow the user's planned block times in that device's time zone. A block is eligible only when it has unfinished tasks, and at most one reminder is sent per device, block, and day. The message includes up to three task names. Four short copy styles are selected with an adaptive UCB policy: it explores styles with little outcome data, favors styles followed by task completion, and discounts styles shown recently so copy can regain novelty. A task completed in the notified block within two hours counts as a positive outcome. This is a small per-user adaptation for this app, not Duolingo's published Recovering Difference Softmax system or a causal experiment; it needs real reminder history before its selections can learn.

The scheduler rereads the current day every minute and selects the active unfinished block, or the nearest upcoming block if the current one has no unfinished tasks. A change to that next activity (block timing/name or its unfinished task list) sends one update push on the next scheduler run. Changes made within five minutes are coalesced to the latest activity. The ordinary block-start reminder still sends at its scheduled time.

## Vercel web app

The public VAPID key is defined in `web/src/lib/config.ts`, so Vercel does not need a `VITE_VAPID_PUBLIC_KEY` environment variable. This key is public by design. The VAPID private key must never be added to the frontend or committed. Push the code to the Vercel-connected GitHub branch to build the frontend. The `vercel.json` header keeps `/service-worker.js` fresh.

## Supabase backend

1. Set `VAPID_PUBLIC_KEY` to the public key in `web/src/lib/config.ts`, `VAPID_PRIVATE_KEY` to its matching private key, and `VAPID_SUBJECT` to an operator contact. `.env.push.local` is ignored and can be used with the Supabase CLI; never commit the private key.

2. Create a random 256-bit `TASK_REMINDER_CRON_SECRET`. Set it as an Edge Function secret and create a Supabase Vault entry named `task_reminder_cron_secret` with the same value. Keep it out of the repo. The scheduled request signs a short-lived timestamp with this secret, so the secret itself is not stored in the cron job or sent in request headers.

3. Deploy both Edge Functions from this repo. Keep JWT verification enabled for `send-task-reminder-test`. `supabase/config.toml` disables gateway JWT verification only for `send-task-reminders`; the function verifies the HMAC signature itself.

   ```powershell
   supabase functions deploy send-task-reminder-test --project-ref YOUR_PROJECT_REF --use-api
   supabase functions deploy send-task-reminders --project-ref YOUR_PROJECT_REF --use-api
   ```

4. Apply the task reminder migrations to a new project in timestamp order. For an existing project, apply only migrations that have not already been applied:

   - `supabase/migrations/20261219000000_task_reminders.sql`
   - `supabase/migrations/20261220000000_task_reminder_copy_rotation.sql`
   - `supabase/migrations/20261221000000_task_reminder_test_cooldown.sql`
   - `supabase/migrations/20261221000100_schedule_task_reminders.sql`
   - `supabase/migrations/20261222000000_task_reminder_adaptive_feedback.sql`
   - `supabase/migrations/20261223000000_task_reminder_next_activity.sql`

   The schedule migration enables `pg_cron`, `pg_net`, and `pgcrypto`, then creates the every-minute job. It requires the Vault secret from step 2 first. The existing production project's migration ledger has entries absent from this repo; do not reset or repair that history to deploy this job. Check the live schema and apply only the missing migration file.

5. Verify that `cron.job` contains the active `send-task-reminders-every-minute` job and that recent `net._http_response` entries have status 200. Remove the job with `select cron.unschedule('send-task-reminders-every-minute');`.

## Test

Automated reminder logic tests are included in `npm test`. They cover skipping completed/empty blocks, choosing the active or next unfinished block, task-specific copy, truncation, novelty recovery, and adaptation toward message styles followed by task completion. Historical sends from before the adaptive feedback migration remain usable for novelty, but only sends with `sent_at` can count as outcomes.

For an immediate push test, first run `npm run check`. In **Me → Reminders**, enable notifications on the device, then tap **Send test notification**. It sends a real push through Supabase to that device and can be used once per minute. The function's browser `OPTIONS` preflight must return 2xx and allow `POST`, `authorization`, `apikey`, `content-type`, and `x-client-info`. For a scheduled test, add a temporary block starting at the next quarter-hour with an unfinished task and save it. The routine editor updates today's open day. Keep the browser open and wait up to two minutes after the block starts; the notification should name the block and include the unfinished task. Mark every task in another test block complete before its start time; no notification should arrive for that block. Remove temporary blocks after testing. For a background test, repeat with the browser closed. On iPhone or iPad, install the Vercel site from Safari's **Add to Home Screen** before enabling notifications.
