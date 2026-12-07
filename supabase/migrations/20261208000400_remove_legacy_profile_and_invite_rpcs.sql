-- The app now accepts invites through accept_team_invite and no longer lists people before sign-in.
drop function if exists public.join_team(text);
drop function if exists public.login_faces();
drop function if exists public.login_faces_v2();

-- Keep the personal-space creator independent of the retired sign-in showcase setting.
create or replace function public.create_personal_space() returns uuid
language plpgsql security definer set search_path = '' as $$
declare t uuid;
begin
  if auth.uid() is null then raise exception 'sign in first'; end if;
  insert into public.teams (name, created_by, is_personal)
  values ('Personal', auth.uid(), true)
  returning id into t;
  insert into public.team_members (team_id, user_id, role, share_progress)
  values (t, auth.uid(), 'owner', false);
  return t;
end $$;

alter table public.profiles drop column if exists show_on_login;
alter table public.teams drop column if exists show_on_login;

notify pgrst, 'reload schema';
