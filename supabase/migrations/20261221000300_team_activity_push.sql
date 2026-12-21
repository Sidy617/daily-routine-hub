-- Give each push subscription independent task-reminder and team-activity choices.
alter table public.task_reminder_subscriptions
  add column task_reminders_enabled boolean not null default true,
  add column team_activity_enabled boolean not null default false,
  add column team_activity_enabled_at timestamptz;

create function private.track_team_activity_push_opt_in() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.team_activity_enabled_at := case
      when new.team_activity_enabled then statement_timestamp()
      else null
    end;
  elsif new.team_activity_enabled is distinct from old.team_activity_enabled then
    new.team_activity_enabled_at := case
      when new.team_activity_enabled then statement_timestamp()
      else null
    end;
  elsif new.team_activity_enabled and new.team_activity_enabled_at is null then
    new.team_activity_enabled_at := statement_timestamp();
  end if;
  return new;
end $$;

create trigger task_reminder_subscriptions_team_activity_opt_in
  before insert or update on public.task_reminder_subscriptions
  for each row execute function private.track_team_activity_push_opt_in();

-- Track delivery per device so one device cannot suppress another device's push.
create table public.team_notification_push_deliveries (
  notification_id uuid not null references public.notifications (id) on delete cascade,
  subscription_id uuid not null references public.task_reminder_subscriptions (id) on delete cascade,
  claimed_at timestamptz not null default statement_timestamp(),
  sent_at timestamptz,
  primary key (notification_id, subscription_id)
);
create index team_notification_push_pending_idx
  on public.team_notification_push_deliveries (claimed_at)
  where sent_at is null;

alter table public.team_notification_push_deliveries enable row level security;
revoke all on public.team_notification_push_deliveries from anon, authenticated;
grant all on public.team_notification_push_deliveries to service_role;

create function public.claim_team_notification_push(
  p_notification_id uuid,
  p_subscription_id uuid
) returns boolean
language plpgsql security definer set search_path = '' as $$
declare claimed_id uuid;
begin
  insert into public.team_notification_push_deliveries (notification_id, subscription_id)
  values (p_notification_id, p_subscription_id)
  on conflict (notification_id, subscription_id) do update
    set claimed_at = statement_timestamp()
    where public.team_notification_push_deliveries.sent_at is null
      and public.team_notification_push_deliveries.claimed_at < statement_timestamp() - interval '5 minutes'
  returning notification_id into claimed_id;
  return claimed_id is not null;
end $$;

revoke all on function public.claim_team_notification_push(uuid, uuid) from public, anon, authenticated;
grant execute on function public.claim_team_notification_push(uuid, uuid) to service_role;

create function public.pending_team_notifications_for_push(p_subscription_id uuid)
returns table (
  notification_id uuid,
  kind text,
  post_id uuid,
  actor_name text,
  post_body text,
  parent_id uuid
)
language sql stable security definer set search_path = '' as $$
  select n.id, n.kind, n.post_id, coalesce(actor.name, 'A teammate'), coalesce(post.body, ''), post.parent_id
  from public.task_reminder_subscriptions subscription
  join public.notifications n on n.recipient_id = subscription.user_id
  join public.posts post on post.id = n.post_id
  join public.team_members membership
    on membership.team_id = post.team_id and membership.user_id = subscription.user_id
  left join public.profiles actor on actor.id = n.actor_id
  where subscription.id = p_subscription_id
    and subscription.team_activity_enabled
    and subscription.team_activity_enabled_at is not null
    and n.read_at is null
    and n.created_at >= subscription.team_activity_enabled_at
    and n.created_at >= statement_timestamp() - interval '24 hours'
    and not exists (
      select 1
      from public.team_notification_push_deliveries delivery
      where delivery.notification_id = n.id
        and delivery.subscription_id = subscription.id
        and (delivery.sent_at is not null
          or delivery.claimed_at >= statement_timestamp() - interval '5 minutes')
    )
  order by n.created_at
  limit 25;
$$;

revoke all on function public.pending_team_notifications_for_push(uuid) from public, anon, authenticated;
grant execute on function public.pending_team_notifications_for_push(uuid) to service_role;

notify pgrst, 'reload schema';
