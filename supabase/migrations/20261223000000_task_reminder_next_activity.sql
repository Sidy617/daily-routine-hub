-- Keep one observed and delivered next-activity signature per device. The
-- minute scheduler coalesces quick edits and sends one update for the latest
-- unfinished activity instead of pushing on every keystroke.
create table public.task_reminder_activity_states (
  subscription_id uuid primary key references public.task_reminder_subscriptions (id) on delete cascade,
  local_date date not null,
  observed_activity_key text,
  notified_activity_key text,
  last_notified_at timestamptz,
  last_message_key text check (last_message_key is null or last_message_key in ('up_next', 'start_one', 'block_count', 'one_step')),
  last_message_sent_at timestamptz,
  updated_at timestamptz not null default now()
);

alter table public.task_reminder_activity_states enable row level security;
revoke all on public.task_reminder_activity_states from anon, authenticated;
grant all on public.task_reminder_activity_states to service_role;

create function public.claim_task_reminder_activity_change(
  p_subscription_id uuid,
  p_local_date date,
  p_activity_key text,
  p_suppress boolean default false
) returns boolean
language plpgsql security definer set search_path = '' as $$
declare current_state public.task_reminder_activity_states%rowtype;
begin
  insert into public.task_reminder_activity_states (
    subscription_id, local_date, observed_activity_key, notified_activity_key
  ) values (
    p_subscription_id, p_local_date, p_activity_key, p_activity_key
  ) on conflict (subscription_id) do nothing;

  select * into current_state
  from public.task_reminder_activity_states
  where subscription_id = p_subscription_id
  for update;

  if current_state.local_date <> p_local_date then
    update public.task_reminder_activity_states
    set local_date = p_local_date,
        observed_activity_key = p_activity_key,
        notified_activity_key = p_activity_key,
        last_notified_at = null,
        updated_at = statement_timestamp()
    where subscription_id = p_subscription_id;
    return false;
  end if;

  if current_state.observed_activity_key is distinct from p_activity_key then
    update public.task_reminder_activity_states
    set observed_activity_key = p_activity_key, updated_at = statement_timestamp()
    where subscription_id = p_subscription_id;
  end if;

  if p_activity_key is null then
    update public.task_reminder_activity_states
    set notified_activity_key = null,
        last_notified_at = null,
        updated_at = statement_timestamp()
    where subscription_id = p_subscription_id;
    return false;
  end if;

  if p_suppress then
    update public.task_reminder_activity_states
    set notified_activity_key = p_activity_key, updated_at = statement_timestamp()
    where subscription_id = p_subscription_id;
    return false;
  end if;

  if current_state.notified_activity_key is distinct from p_activity_key
     and (current_state.last_notified_at is null
       or current_state.last_notified_at <= statement_timestamp() - interval '5 minutes') then
    update public.task_reminder_activity_states
    set notified_activity_key = p_activity_key,
        last_notified_at = statement_timestamp(),
        updated_at = statement_timestamp()
    where subscription_id = p_subscription_id;
    return true;
  end if;

  return false;
end;
$$;

revoke all on function public.claim_task_reminder_activity_change(uuid, date, text, boolean) from public, anon, authenticated;
grant execute on function public.claim_task_reminder_activity_change(uuid, date, text, boolean) to service_role;
