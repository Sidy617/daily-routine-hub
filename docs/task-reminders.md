# Task reminder push setup

Task reminders are opt-in and device-specific. Vercel hosts the web app and service worker. Supabase stores browser subscriptions, checks each user's local block schedule every minute, and sends the push. The service worker displays it and opens the matching day when tapped.

## Vercel web app

1. Generate a VAPID key pair once. The local pair is in the ignored `.env.push.local`; its public half is in `web/.env.local`. Never commit either file.
2. In **Vercel → Project → Settings → Environment Variables**, add `VITE_VAPID_PUBLIC_KEY` with the generated public key. Select **Production** and **Preview** (and **Development** if Vercel development deployments are used). This public key is bundled into the website at build time; the private key must never be added to Vercel as a `VITE_` variable.
3. Redeploy after setting the variable. Vercel deploys this project's `dist` output when changes reach the connected GitHub deployment branch. Local edits alone do not update the public website.

`vercel.json` sets `/service-worker.js` to `Cache-Control: no-cache` so browsers can pick up worker updates.

## Supabase backend

1. Apply `supabase/migrations/20261219000000_task_reminders.sql` to the production Supabase project.
2. Set the Edge Function secrets and deploy it:

   ```powershell
   supabase secrets set VAPID_PUBLIC_KEY=your_vapid_public_key VAPID_PRIVATE_KEY=your_vapid_private_key VAPID_SUBJECT=mailto:your-real-contact@example.com
   supabase functions deploy send-task-reminders
   ```

   Supabase provides `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` to Edge Functions. Keep the service-role key and VAPID private key in Supabase secrets or Vault, never in the web app, Vercel frontend variables, or source control. Replace the example subject with a real contact email for the app operator.

3. In the Supabase Dashboard, enable `pg_cron`, `pg_net` and `vault`. Store the project URL and service-role key in Vault:

   ```sql
   select vault.create_secret('https://YOUR_PROJECT_REF.supabase.co', 'task_reminder_project_url');
   select vault.create_secret('YOUR_SERVICE_ROLE_KEY', 'task_reminder_service_key');
   ```

4. Schedule the Edge Function every minute:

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

Locally, set `VITE_VAPID_PUBLIC_KEY` in `web/.env.local` and restart Vite. In **Me → Reminders**, choose **Send a test notification** to check browser permission and display. To enable real reminders, the Supabase migration must already be applied.

For a production test, push the code to the Vercel connected branch after configuring its public key. Apply the Supabase migration, deploy the function, set its secrets, and install the Cron job. Then enable reminders in **Me → Reminders** and set a block for the next quarter-hour. The scheduler also creates today's routine from saved blocks if the user has not opened that day. On iPhone or iPad, install the Vercel site from Safari's **Add to Home Screen** before enabling notifications.
