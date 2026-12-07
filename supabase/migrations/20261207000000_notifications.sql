-- Small, in-app notifications for Board tags and replies.
-- Notifications are created by the database, never by a client.

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  recipient_id uuid not null references public.profiles (id) on delete cascade,
  actor_id uuid not null references public.profiles (id) on delete cascade,
  post_id uuid not null references public.posts (id) on delete cascade,
  kind text not null check (kind in ('tag', 'reply')),
  created_at timestamptz not null default now(),
  read_at timestamptz,
  unique (recipient_id, kind, post_id)
);
create index notifications_recipient_idx on public.notifications (recipient_id, created_at desc);

alter table public.notifications enable row level security;

create policy notifications_read on public.notifications for select to authenticated
  using (recipient_id = auth.uid());
create policy notifications_mark_read on public.notifications for update to authenticated
  using (recipient_id = auth.uid())
  with check (recipient_id = auth.uid());

revoke all on public.notifications from anon;
grant select, update on public.notifications to authenticated;

create function private.notification_read_only() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.recipient_id <> old.recipient_id
     or new.actor_id <> old.actor_id
     or new.post_id <> old.post_id
     or new.kind <> old.kind
     or new.created_at <> old.created_at then
    raise exception 'only read_at can change';
  end if;
  return new;
end $$;

create trigger notifications_read_only before update on public.notifications
  for each row execute function private.notification_read_only();

create function private.notify_post() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  person uuid;
begin
  -- A reply notifies the author of the parent line, but never the writer themself.
  if new.kind = 'reply' then
    insert into public.notifications (recipient_id, actor_id, post_id, kind)
    select p.user_id, new.user_id, new.id, 'reply'
    from public.posts p
    where p.id = new.parent_id and p.user_id <> new.user_id
    on conflict (recipient_id, kind, post_id) do nothing;
    return new;
  end if;

  -- A new tag notifies each tagged teammate, excluding the writer.
  foreach person in array new.people loop
    if person <> new.user_id then
      insert into public.notifications (recipient_id, actor_id, post_id, kind)
      values (person, new.user_id, new.id, 'tag')
      on conflict (recipient_id, kind, post_id) do nothing;
    end if;
  end loop;
  return new;
end $$;

create trigger posts_notify after insert on public.posts
  for each row execute function private.notify_post();

alter publication supabase_realtime add table public.notifications;

notify pgrst, 'reload schema';
