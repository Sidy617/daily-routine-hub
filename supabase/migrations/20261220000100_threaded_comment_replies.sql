-- Give each profile a stable, unique handle for reply mentions.
alter table public.profiles add column username text;

with handles as (
  select
    id,
    coalesce(
      nullif(trim(both '.' from regexp_replace(lower(name), '[^a-z0-9._]+', '.', 'g')), ''),
      'member'
    ) as base
  from public.profiles
)
update public.profiles p
set username = left(handles.base, 17) || '.' || substring(replace(p.id::text, '-', '') from 1 for 12)
from handles
where handles.id = p.id;

alter table public.profiles alter column username set not null;
alter table public.profiles
  add constraint profiles_username_format
  check (username ~ '^[a-z0-9._]{3,30}$');
create unique index profiles_username_unique on public.profiles (username);

create or replace function public.on_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  display_name text;
  handle_base text;
begin
  display_name := left(coalesce(new.raw_user_meta_data ->> 'name', ''), 40);
  handle_base := coalesce(
    nullif(trim(both '.' from regexp_replace(lower(display_name), '[^a-z0-9._]+', '.', 'g')), ''),
    'member'
  );
  insert into public.profiles (id, name, username)
  values (
    new.id,
    display_name,
    left(handle_base, 17) || '.' || substring(replace(new.id::text, '-', '') from 1 for 12)
  );
  return new;
end $$;

-- Keep each reply in its original top-level thread while recording which
-- specific comment it answers.
alter table public.posts
  add column reply_to_id uuid references public.posts (id) on delete cascade;

update public.posts
set reply_to_id = parent_id
where kind = 'reply' and reply_to_id is null;

alter table public.posts
  add constraint posts_reply_target_required
  check ((kind = 'reply') = (reply_to_id is not null));

create index posts_reply_to_idx on public.posts (reply_to_id);

drop policy posts_insert on public.posts;
create policy posts_insert on public.posts for insert to authenticated
  with check (
    user_id = auth.uid()
    and private.in_team(team_id)
    and private.all_in_team(people, team_id)
    and (parent_id is null or exists (
      select 1 from public.posts root
      where root.id = posts.parent_id and root.team_id = posts.team_id and root.parent_id is null
    ))
    and (reply_to_id is null or exists (
      select 1 from public.posts target
      where target.id = posts.reply_to_id
        and target.team_id = posts.team_id
        and (target.id = posts.parent_id or target.parent_id = posts.parent_id)
    ))
  );

create or replace function private.post_edit() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.team_id <> old.team_id or new.user_id <> old.user_id or new.kind <> old.kind
     or new.parent_id is distinct from old.parent_id
     or new.reply_to_id is distinct from old.reply_to_id
     or new.date <> old.date or new.created_at <> old.created_at then
    raise exception 'only the words and tags of a line can change';
  end if;
  new.edited_at = now();
  return new;
end $$;

create or replace function private.notify_post() returns trigger
language plpgsql security definer set search_path = '' as $$
declare person uuid;
begin
  -- A reply notifies the author of the specific comment it answers.
  if new.kind = 'reply' then
    insert into public.notifications (recipient_id, actor_id, post_id, kind)
    select target.user_id, new.user_id, new.id, 'reply'
    from public.posts target
    where target.id = new.reply_to_id and target.user_id <> new.user_id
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

notify pgrst, 'reload schema';
