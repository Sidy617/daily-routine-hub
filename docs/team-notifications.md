# Team activity notifications

New Board lines create an in-app notification for each other team member. Tagged people receive a tag notification in place of the general post notification. A reply notifies the original line's author. Authors never notify themselves. Replies and tags keep the existing bell badge, live update, haptic, and mark-read behavior.

Browser pushes are optional per device in **Me → Notifications → Team activity**. They are off by default and independent from task reminders. Pushes are sent by the existing minute scheduler, only for unread team notifications created after that device enabled team activity, and are retried safely per notification and device. Notifications older than 24 hours are not pushed. Opening a push takes the person to the post or reply thread.

Apply these migrations in order after the existing notification and task-reminder migrations:

- `supabase/migrations/20261221000200_team_post_notifications.sql`
- `supabase/migrations/20261221000300_team_activity_push.sql`

Deploy the updated `send-task-reminders` function after the migrations. Keep `TASK_REMINDER_CRON_SECRET` configured in the Edge Function and Supabase Vault. The minute scheduler uses that secret to authenticate its request.
