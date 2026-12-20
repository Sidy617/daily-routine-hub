-- Before applying, set TASK_REMINDER_CRON_SECRET for the Edge Function and store
-- the same value in Supabase Vault as task_reminder_cron_secret. Keep it out of git.
create extension if not exists pgcrypto with schema extensions;
create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

grant usage on schema cron to postgres;
grant all privileges on all tables in schema cron to postgres;

do $$
begin
  if not exists (
    select 1 from vault.secrets where name = 'task_reminder_cron_secret'
  ) then
    raise exception 'Create the task_reminder_cron_secret in Supabase Vault before applying this migration';
  end if;
end;
$$;

select cron.schedule(
  'send-task-reminders-every-minute',
  '* * * * *',
  $job$
    with cron_request as (
      select
        extract(epoch from clock_timestamp())::bigint::text as issued_at,
        (
          select decrypted_secret
          from vault.decrypted_secrets
          where name = 'task_reminder_cron_secret'
        ) as cron_secret
    )
    select net.http_post(
      url := 'https://sqnhrrrvvqveaskpamro.supabase.co/functions/v1/send-task-reminders',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'apikey', 'sb_publishable_LrKafBtZm680Gb5ELFfCPA_is1qO51I',
        -- pg_net retains queued headers, so send a short-lived HMAC instead of the Vault secret.
        'x-task-reminder-timestamp', cron_request.issued_at,
        'x-task-reminder-signature', encode(
          extensions.hmac(cron_request.issued_at || '.send-task-reminders', cron_request.cron_secret, 'sha256'),
          'hex'
        )
      ),
      body := '{}'::jsonb,
      timeout_milliseconds := 30000
    ) as request_id
    from cron_request;
  $job$
);
