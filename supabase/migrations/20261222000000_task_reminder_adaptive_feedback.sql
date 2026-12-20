-- Record successful delivery and whether a task in that block is completed
-- within two hours. The reminder selector uses these observations to adapt copy.
alter table public.task_reminder_deliveries
  add column sent_at timestamptz,
  add column rewarded_at timestamptz;

create index task_reminder_deliveries_adaptive_history_idx
  on public.task_reminder_deliveries (subscription_id, created_at desc)
  where message_key is not null and sent_at is not null;

create function public.capture_task_reminder_completion() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.status is distinct from 'done' and new.status = 'done' then
    update public.task_reminder_deliveries as delivery
    set rewarded_at = statement_timestamp()
    where delivery.day_block_id = new.day_block_id
      and delivery.sent_at is not null
      and delivery.sent_at <= statement_timestamp()
      and delivery.sent_at >= statement_timestamp() - interval '2 hours'
      and delivery.rewarded_at is null;
  end if;
  return new;
end;
$$;

revoke all on function public.capture_task_reminder_completion() from public, anon, authenticated;

create trigger tasks_capture_task_reminder_completion
  after update of status on public.tasks
  for each row execute function public.capture_task_reminder_completion();
