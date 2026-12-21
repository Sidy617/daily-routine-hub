# Team activity notifications

New Board lines create an in-app notification for each other team member. Tagged people receive a tag notification in place of the general post notification. A reply notifies the author of its parent line. Authors never notify themselves. Activity appears in the bell by default; no browser permission is needed for in-app notifications.

**Me → Notifications → Team notifications** shows that in-app activity is on. **Team activity push** is an optional per-device setting and is off until a person enables it. Task reminders are independent.

Browser pushes use **Simulation Routine** as their title and keep a unique notification tag for each event. A new post, reply or tag therefore does not replace an earlier unopened card. The operating system may visually group cards from the same app or site, but that presentation varies by platform. Pushes are sent by the existing minute scheduler, only for unread team notifications created after that device enabled team activity. Delivery is retried safely per notification and device; notifications older than 24 hours are not pushed. Opening a push takes the person to the relevant post or reply thread.

The bell's **What's new** section announces app features separately from team activity. Add a concise entry to `web/src/lib/app-updates.ts` when releasing a feature. Seen announcements are saved per account on that browser/device.

Apply these migrations in order after the existing notification and task-reminder migrations:

- `supabase/migrations/20261221000200_team_post_notifications.sql`
- `supabase/migrations/20261221000300_team_activity_push.sql`

Deploy the updated `send-task-reminders` function after the migrations. Keep `TASK_REMINDER_CRON_SECRET` configured in the Edge Function and Supabase Vault. The minute scheduler uses that secret to authenticate its request.
