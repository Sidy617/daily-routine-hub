-- Prefer a shared team over a private space when a device has no saved choice.
create or replace function public.my_team_summary(preferred_id uuid default null)
returns table (id uuid, name text, created_by uuid, is_personal boolean)
language sql stable security definer set search_path = '' as $$
  select t.id, t.name, t.created_by, t.is_personal
  from public.team_members m
  join public.teams t on t.id = m.team_id
  where auth.uid() is not null
    and m.user_id = auth.uid()
  order by t.is_personal, (preferred_id is not null and m.team_id = preferred_id) desc, m.joined_at
  limit 1;
$$;

-- Join an invite once and return enough information to confirm the result to the person.
create function public.accept_team_invite(code text)
returns table (team_id uuid, team_name text, already_member boolean)
language plpgsql security definer set search_path = '' as $$
declare target_id uuid; target_name text; existed boolean;
begin
  if auth.uid() is null then raise exception 'sign in first'; end if;
  select t.id, t.name into target_id, target_name
  from public.teams t
  where t.invite_code = lower(trim(code)) and not t.is_personal;
  if target_id is null then raise exception 'invite not found'; end if;

  select exists (
    select 1 from public.team_members m
    where m.team_id = target_id and m.user_id = auth.uid()
  ) into existed;
  insert into public.team_members (team_id, user_id)
  values (target_id, auth.uid())
  on conflict do nothing;

  return query select target_id, target_name, existed;
end $$;
revoke execute on function public.accept_team_invite(text) from public, anon;
grant execute on function public.accept_team_invite(text) to authenticated;

notify pgrst, 'reload schema';
