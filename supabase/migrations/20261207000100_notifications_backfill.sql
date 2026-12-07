-- Show recent tags and replies that happened before notifications were enabled.
-- The unique constraint makes this safe to run once or more than once.

insert into public.notifications (recipient_id, actor_id, post_id, kind)
select tagged.person, p.user_id, p.id, 'tag'
from public.posts p
cross join lateral unnest(p.people) as tagged(person)
where p.created_at >= now() - interval '14 days'
  and tagged.person <> p.user_id
on conflict (recipient_id, kind, post_id) do nothing;

insert into public.notifications (recipient_id, actor_id, post_id, kind)
select parent.user_id, reply.user_id, reply.id, 'reply'
from public.posts reply
join public.posts parent on parent.id = reply.parent_id
where reply.kind = 'reply'
  and reply.created_at >= now() - interval '14 days'
  and parent.user_id <> reply.user_id
on conflict (recipient_id, kind, post_id) do nothing;

notify pgrst, 'reload schema';
