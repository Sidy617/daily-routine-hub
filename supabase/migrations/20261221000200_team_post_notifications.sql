-- Notify teammates when a new top-level line is posted.
-- Tagged teammates receive the more specific tag notification instead.

alter table public.notifications
  drop constraint if exists notifications_kind_check;

alter table public.notifications
  add constraint notifications_kind_check check (kind in ('post', 'tag', 'reply'));

create or replace function private.notify_post() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  person uuid;
  parent_author uuid;
begin
  -- A reply notifies its parent author, but never its writer.
  if new.kind = 'reply' then
    select p.user_id into parent_author
    from public.posts p
    where p.id = new.parent_id;

    if parent_author is not null and parent_author <> new.user_id then
      insert into public.notifications (recipient_id, actor_id, post_id, kind)
      values (parent_author, new.user_id, new.id, 'reply')
      on conflict (recipient_id, kind, post_id) do nothing;
    end if;
  end if;

  -- Tags are targeted. If a reply's parent author is also tagged, keep one alert.
  foreach person in array new.people loop
    if person <> new.user_id and person is distinct from parent_author then
      insert into public.notifications (recipient_id, actor_id, post_id, kind)
      values (person, new.user_id, new.id, 'tag')
      on conflict (recipient_id, kind, post_id) do nothing;
    end if;
  end loop;

  -- A new top-level line notifies the rest of its team. Tagged people already
  -- receive the specific tag notification above, so they are excluded here.
  if new.parent_id is null then
    insert into public.notifications (recipient_id, actor_id, post_id, kind)
    select member.user_id, new.user_id, new.id, 'post'
    from public.team_members member
    where member.team_id = new.team_id
      and member.user_id <> new.user_id
      and not (member.user_id = any(new.people))
    on conflict (recipient_id, kind, post_id) do nothing;
  end if;

  return new;
end $$;

notify pgrst, 'reload schema';
