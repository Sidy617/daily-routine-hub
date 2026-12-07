-- Private-by-default team membership, per-team routine sharing, and owner controls.

alter table public.team_members
  add column role text not null default 'member' check (role in ('owner', 'member')),
  add column share_progress boolean not null default false;
alter table public.teams add column is_personal boolean not null default false;

-- Preserve the sharing choice people already made before it became team-specific.
update public.team_members m
set share_progress = coalesce(p.share_progress, false)
from public.profiles p
where p.id = m.user_id;

-- Preserve an active creator; otherwise use the earliest member as team owner.
update public.teams t
set created_by = (
  select m.user_id from public.team_members m
  where m.team_id = t.id order by m.joined_at limit 1
)
where (t.created_by is null or not exists (
    select 1 from public.team_members m where m.team_id = t.id and m.user_id = t.created_by
  ))
  and exists (select 1 from public.team_members m where m.team_id = t.id);

update public.team_members m
set role = 'owner'
from public.teams t
where t.id = m.team_id and t.created_by = m.user_id;

create function private.is_team_owner(t uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.team_members
    where team_id = t and user_id = auth.uid() and role = 'owner'
  );
$$;
revoke execute on function private.is_team_owner(uuid) from public, anon;
grant execute on function private.is_team_owner(uuid) to authenticated;

-- Routine visibility now requires both people to share a team where its owner opted in.
create or replace function private.can_view(owner uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select owner = auth.uid()
    or exists (
      select 1
      from public.team_members mine
      join public.team_members theirs on theirs.team_id = mine.team_id
      where mine.user_id = auth.uid()
        and theirs.user_id = owner
        and theirs.share_progress
    );
$$;

-- Invite codes are no longer readable from the teams table by ordinary members.
revoke select on public.teams from authenticated;
grant select (id, name, created_by, created_at, show_on_login, is_personal) on public.teams to authenticated;

drop policy if exists members_leave on public.team_members;
create policy members_leave on public.team_members for delete to authenticated
  using (user_id = auth.uid() and role <> 'owner');
create policy members_owner_remove on public.team_members for delete to authenticated
  using (private.is_team_owner(team_id) and role <> 'owner');

create or replace function public.create_team(team_name text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare t uuid;
begin
  if auth.uid() is null then raise exception 'sign in first'; end if;
  if char_length(trim(team_name)) not between 1 and 40 then raise exception 'team name must be 1 to 40 characters'; end if;
  insert into public.teams (name, created_by) values (trim(team_name), auth.uid()) returning id into t;
  insert into public.team_members (team_id, user_id, role) values (t, auth.uid(), 'owner');
  return t;
end $$;

create function public.create_personal_space() returns uuid
language plpgsql security definer set search_path = '' as $$
declare t uuid;
begin
  if auth.uid() is null then raise exception 'sign in first'; end if;
  insert into public.teams (name, created_by, show_on_login, is_personal) values ('Personal', auth.uid(), false, true) returning id into t;
  insert into public.team_members (team_id, user_id, role, share_progress) values (t, auth.uid(), 'owner', false);
  return t;
end $$;

create function public.team_invite_code(t uuid) returns text
language plpgsql stable security definer set search_path = '' as $$
declare code text;
begin
  if not private.is_team_owner(t) then raise exception 'only the team owner can view its invite'; end if;
  select invite_code into code from public.teams where id = t and not is_personal;
  if code is null then raise exception 'personal spaces do not have invites'; end if;
  return code;
end $$;

create function public.rotate_team_invite(t uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare code text;
begin
  if not private.is_team_owner(t) then raise exception 'only the team owner can change its invite'; end if;
  update public.teams
  set invite_code = encode(extensions.gen_random_bytes(6), 'hex')
  where id = t
  returning invite_code into code;
  return code;
end $$;

create function public.remove_team_member(t uuid, member uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_team_owner(t) then raise exception 'only the team owner can remove members'; end if;
  if exists (select 1 from public.team_members where team_id = t and user_id = member and role = 'owner') then
    raise exception 'transfer ownership before removing the owner';
  end if;
  delete from public.team_members where team_id = t and user_id = member;
end $$;

create function public.set_team_sharing(t uuid, share boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'sign in first'; end if;
  update public.team_members set share_progress = share where team_id = t and user_id = auth.uid();
  if not found then raise exception 'not a member of this team'; end if;
end $$;

revoke execute on function public.create_personal_space(), public.team_invite_code(uuid), public.rotate_team_invite(uuid), public.remove_team_member(uuid, uuid), public.set_team_sharing(uuid, boolean) from public, anon;
grant execute on function public.create_personal_space(), public.team_invite_code(uuid), public.rotate_team_invite(uuid), public.remove_team_member(uuid, uuid), public.set_team_sharing(uuid, boolean) to authenticated;

-- Stop public profile discovery at the API, including functions from earlier releases.
update public.profiles set show_on_login = false;
update public.teams set show_on_login = false;
alter table public.profiles alter column show_on_login set default false;
revoke execute on function public.login_faces() from public, anon, authenticated;
revoke execute on function public.login_faces_v2() from public, anon, authenticated;

-- Profile photos are private objects; authenticated teammates can see them after joining.
update storage.buckets set public = false where id = 'avatars';
create policy avatars_read_team on storage.objects for select to authenticated
  using (
    bucket_id = 'avatars'
    and (
      (storage.foldername(name))[1] = auth.uid()::text
      or private.shares_team(((storage.foldername(name))[1])::uuid)
    )
  );

notify pgrst, 'reload schema';
