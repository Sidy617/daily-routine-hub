-- Keep a short history of reminder wording so each device can avoid repeating
-- the same copy when another eligible block reminder is sent.
alter table public.task_reminder_deliveries
  add column message_key text check (message_key is null or message_key in ('up_next', 'start_one', 'block_count', 'one_step'));

create index task_reminder_deliveries_recent_copy_idx
  on public.task_reminder_deliveries (subscription_id, created_at desc)
  where message_key is not null;
