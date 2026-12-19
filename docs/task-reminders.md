# Task reminder push setup

Task reminders are opt-in and device-specific. Vercel hosts the web app and service worker. Supabase stores browser subscriptions, checks each user's local block schedule every minute, and sends the push. The service worker displays it and opens the matching day when tapped.

## Vercel web app

The public VAPID key is defined in `web/src/lib/config.ts`, so Vercel does not need a `VITE_VAPID_PUBLIC_KEY` environment variable. This key is public by design. The VAPID private key must never be added to the frontend or committed. Push the code to the Vercel-connected GitHub branch to build the frontend. The `vercel.json` header keeps `/service-worker.js` fresh.

## Supabase backend

1. Apply `supabase/migrations/20261219000000_task_reminders.sql` to the production Supabase project.
2. In Supabase Edge Function secrets, set `VAPID_PUBLIC_KEY` to the exact public key in `web/src/lib/config.ts`, `VAPID_PRIVATE_KEY` to the matching private key from the ignored `.env.push.local`, and `VAPID_SUBJECT` to a real operator contact such as `mailto:you@example.com`.

   Or, after replacing the example `VAPID_SUBJECT` in `.env.push.local`, set the file's values with the CLI:

   ```powershell
   supabase secrets set --env-file .env.push.local
   ```

   Supabase provides `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` to Edge Functions. Keep the service-role key and VAPID private key in Supabase secrets or Vault, never in the web app, Vercel frontend variables, or source control.

3. Deploy the function:

   ```powershell
   supabase functions deploy send-task-reminders
   ```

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

In **Me → Reminders**, enable notifications on the device. For an end-to-end test, add a temporary block starting at the next quarter-hour with an unfinished task and save it. The routine editor updates today's open day. Keep the browser open and wait up to two minutes after the block starts. Remove the temporary block after testing. For a background test, repeat with the browser closed. On iPhone or iPad, install the Vercel site from Safari's **Add to Home Screen** before enabling notifications.
