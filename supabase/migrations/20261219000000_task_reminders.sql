-- Device subscriptions for opt-in task reminders. A user may have one row per device.
create table public.task_reminder_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  endpoint text not null unique,
  subscription jsonb not null,
  timezone text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint task_reminder_timezone_valid check (timezone <> '')
);
create index task_reminder_subscriptions_user_idx on public.task_reminder_subscriptions (user_id);
alter table public.task_reminder_subscriptions enable row level security;
create policy task_reminder_subscriptions_read on public.task_reminder_subscriptions
  for select to authenticated using (user_id = auth.uid());
create policy task_reminder_subscriptions_insert on public.task_reminder_subscriptions
  for insert to authenticated with check (user_id = auth.uid());
create policy task_reminder_subscriptions_update on public.task_reminder_subscriptions
  for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy task_reminder_subscriptions_delete on public.task_reminder_subscriptions
  for delete to authenticated using (user_id = auth.uid());
grant select, insert, update, delete on public.task_reminder_subscriptions to authenticated;
revoke all on public.task_reminder_subscriptions from anon;

create trigger task_reminder_subscriptions_touch before update on public.task_reminder_subscriptions
  for each row execute function public.touch_row();

-- A retry-safe claim prevents the minute scheduler from delivering the same reminder twice.
create table public.task_reminder_deliveries (
  id uuid primary key default gen_random_uuid(),
  subscription_id uuid not null references public.task_reminder_subscriptions (id) on delete cascade,
  day_block_id uuid not null references public.day_blocks (id) on delete cascade,
  local_date date not null,
  created_at timestamptz not null default now(),
  unique (subscription_id, day_block_id, local_date)
);
alter table public.task_reminder_deliveries enable row level security;
revoke all on public.task_reminder_deliveries from anon, authenticated;
grant all on public.task_reminder_deliveries to service_role;

-- Materialize tomorrow's routine on the server too, so reminders still work if the user
-- hasn't opened the app since yesterday. This is only callable by the scheduler's service role.
create function public.open_day_for_reminders(p_user_id uuid, p_date date) returns uuid
language plpgsql security definer set search_path = '' as $$
declare day_id uuid; b record; nb uuid; i int;
begin
  insert into public.days (user_id, date) values (p_user_id, p_date)
    on conflict (user_id, date) do nothing returning id into day_id;
  if day_id is null then
    select id into day_id from public.days where user_id = p_user_id and date = p_date;
    return day_id;
  end if;
  for b in select * from public.blocks where user_id = p_user_id order by position, starts loop
    insert into public.day_blocks (day_id, user_id, name, starts, ends, position)
      values (day_id, p_user_id, b.name, b.starts, b.ends, b.position) returning id into nb;
    for i in 1 .. coalesce(array_length(b.tasks, 1), 0) loop
      insert into public.tasks (day_id, day_block_id, user_id, text, position)
        values (day_id, nb, p_user_id, b.tasks[i], i);
    end loop;
  end loop;
  return day_id;
end $$;
revoke all on function public.open_day_for_reminders(uuid, date) from public, anon, authenticated;
grant execute on function public.open_day_for_reminders(uuid, date) to service_role;
