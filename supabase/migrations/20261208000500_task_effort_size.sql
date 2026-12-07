alter table public.tasks
  add column effort_size text
  check (effort_size in ('small', 'medium', 'large'));

notify pgrst, 'reload schema';
