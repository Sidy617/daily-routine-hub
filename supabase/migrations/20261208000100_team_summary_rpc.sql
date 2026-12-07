-- Load a user's team without granting table-wide access to teams (which contains invite codes).
create function public.my_team_summary(preferred_id uuid default null)
returns table (id uuid, name text, created_by uuid, is_personal boolean)
language sql stable security definer set search_path = '' as $$
  select t.id, t.name, t.created_by, t.is_personal
  from public.team_members m
  join public.teams t on t.id = m.team_id
  where auth.uid() is not null
    and m.user_id = auth.uid()
    and (preferred_id is null or m.team_id = preferred_id)
  order by m.joined_at
  limit 1;
$$;
revoke execute on function public.my_team_summary(uuid) from public, anon;
grant execute on function public.my_team_summary(uuid) to authenticated;

notify pgrst, 'reload schema';
