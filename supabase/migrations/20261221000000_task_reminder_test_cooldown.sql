-- A test push is available only to the owner of a saved device subscription.
-- This table enforces a one-minute cooldown per device in the Edge Function.
create table public.task_reminder_test_cooldowns (
  subscription_id uuid primary key references public.task_reminder_subscriptions (id) on delete cascade,
  last_sent_at timestamptz not null default now()
);
alter table public.task_reminder_test_cooldowns enable row level security;
revoke all on public.task_reminder_test_cooldowns from anon, authenticated;
grant all on public.task_reminder_test_cooldowns to service_role;

create function public.claim_task_reminder_test(p_subscription_id uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare claimed boolean := false;
begin
  insert into public.task_reminder_test_cooldowns as current_cooldown (subscription_id, last_sent_at)
    values (p_subscription_id, now())
  on conflict (subscription_id) do update
    set last_sent_at = excluded.last_sent_at
    where current_cooldown.last_sent_at <= now() - interval '60 seconds'
  returning true into claimed;
  return coalesce(claimed, false);
end $$;
revoke all on function public.claim_task_reminder_test(uuid) from public, anon, authenticated;
grant execute on function public.claim_task_reminder_test(uuid) to service_role;
