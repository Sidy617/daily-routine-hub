-- Recaps are enabled by default and are controlled by each space owner.
alter table public.teams
  add column weekly_recap_enabled boolean not null default true;

-- Return the recap preference with the signed-in person's selected team.
drop function if exists public.my_team_summary(uuid);
create function public.my_team_summary(preferred_id uuid default null)
returns table (id uuid, name text, created_by uuid, is_personal boolean, weekly_recap_enabled boolean)
language sql stable security definer set search_path = '' as $$
  select t.id, t.name, t.created_by, t.is_personal, t.weekly_recap_enabled
  from public.team_members m
  join public.teams t on t.id = m.team_id
  where auth.uid() is not null
    and m.user_id = auth.uid()
  order by t.is_personal, (preferred_id is not null and m.team_id = preferred_id) desc, m.joined_at
  limit 1;
$$;
revoke execute on function public.my_team_summary(uuid) from public, anon;
grant execute on function public.my_team_summary(uuid) to authenticated;

create function public.set_team_recap_enabled(t uuid, enabled boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_team_owner(t) then raise exception 'only the space owner can change recap settings'; end if;
  update public.teams set weekly_recap_enabled = enabled where id = t;
  if not found then raise exception 'space not found'; end if;
end $$;
revoke execute on function public.set_team_recap_enabled(uuid, boolean) from public, anon;
grant execute on function public.set_team_recap_enabled(uuid, boolean) to authenticated;

notify pgrst, 'reload schema';
