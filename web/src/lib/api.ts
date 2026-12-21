import { createClient } from '@supabase/supabase-js';
import { SUPABASE_KEY, SUPABASE_URL } from './config';
import type { AppNotification, Block, BlockTotal, Day, DayBlock, DayTotal, FullDay, Pin, Post, PostKind, Profile, Reaction, ReactionKind, Status, Task, Team } from './types';
import type { ImportedDay } from './importOld';
import { defaultUsername } from './people';
import { planIsEmpty, planRoutineChange } from './routine';

export const db = createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
});

function must<T>(res: { data: T | null; error: { message: string } | null }): T {
  if (res.error) throw new Error(res.error.message);
  return res.data as T;
}

function isMissingColumn(error: { code?: string | null; message?: string | null }, column: string): boolean {
  const message = error.message ?? '';
  return (error.code === '42703' || error.code === 'PGRST204' || /schema cache/i.test(message)) && message.includes(column);
}

// People and teams -------------------------------------------------------

export async function getProfile(id: string): Promise<Profile | null> {
  const current = await db.from('profiles').select('id,name,username,colour,theme,share_progress,photo_url,avatar,focus,show_here').eq('id', id).maybeSingle();
  if (!current.error) return current.data as Profile | null;
  if (!isMissingColumn(current.error, 'username')) throw new Error(current.error.message);
  const legacy = must(await db.from('profiles').select('id,name,colour,theme,share_progress,photo_url,avatar,focus,show_here').eq('id', id).maybeSingle()) as Omit<Profile, 'username'> | null;
  return legacy ? { ...legacy, username: defaultUsername(legacy.id, legacy.name) } : null;
}

export async function updateProfile(id: string, patch: Partial<Omit<Profile, 'id'>>) {
  must(await db.from('profiles').update(patch).eq('id', id));
}

export async function myTeam(preferredTeamId?: string): Promise<Team | null> {
  const rows = must(await db.rpc('my_team_summary', { preferred_id: preferredTeamId ?? null })) as Team[];
  return rows[0] ?? null;
}

export async function teamPeople(teamId: string): Promise<Profile[]> {
  const current = await db.from('team_members').select('role,share_progress,profiles(id,name,username,colour,theme,photo_url,avatar,focus,show_here)').eq('team_id', teamId).order('joined_at');
  const rows = current.error && isMissingColumn(current.error, 'username')
    ? must(await db.from('team_members').select('role,share_progress,profiles(id,name,colour,theme,photo_url,avatar,focus,show_here)').eq('team_id', teamId).order('joined_at'))
    : must(current);
  return (rows as unknown as { role: 'owner' | 'member'; share_progress: boolean; profiles: (Omit<Profile, 'share_progress' | 'username'> & { username?: string }) | null }[])
    .flatMap((r) => r.profiles ? [{
      ...r.profiles,
      username: r.profiles.username ?? defaultUsername(r.profiles.id, r.profiles.name),
      share_progress: r.share_progress,
      team_role: r.role,
    }] : []);
}

export async function joinTeam(code: string): Promise<{ teamId: string; teamName: string; alreadyMember: boolean }> {
  const rows = must(await db.rpc('accept_team_invite', { code })) as { team_id: string; team_name: string; already_member: boolean }[];
  const result = rows[0];
  if (!result) throw new Error('Invite link did not return a team. Try again or ask for a new link.');
  return { teamId: result.team_id, teamName: result.team_name, alreadyMember: result.already_member };
}

export async function createTeam(name: string) {
  return must(await db.rpc('create_team', { team_name: name })) as string;
}

export async function createPersonalSpace() {
  return must(await db.rpc('create_personal_space')) as string;
}

export async function setTeamSharing(teamId: string, share: boolean) {
  must(await db.rpc('set_team_sharing', { t: teamId, share }));
}

export async function teamInviteCode(teamId: string): Promise<string> {
  return must(await db.rpc('team_invite_code', { t: teamId })) as string;
}

export async function rotateTeamInvite(teamId: string): Promise<string> {
  return must(await db.rpc('rotate_team_invite', { t: teamId })) as string;
}

export async function removeTeamMember(teamId: string, userId: string) {
  must(await db.rpc('remove_team_member', { t: teamId, member: userId }));
}

export async function setTeamRecapEnabled(teamId: string, enabled: boolean) {
  must(await db.rpc('set_team_recap_enabled', { t: teamId, enabled }));
}

/** Uploads my photo into my own folder and points my profile at it. Returns the new address. */
export async function setMyPhoto(userId: string, photo: Blob, oldUrl: string | null): Promise<string> {
  const path = `${userId}/${Date.now()}.jpg`;
  must(await db.storage.from('avatars').upload(path, photo, { contentType: 'image/jpeg', cacheControl: '31536000', upsert: false }));
  const url = db.storage.from('avatars').getPublicUrl(path).data.publicUrl;
  await updateProfile(userId, { photo_url: url });
  await removeStoredPhoto(oldUrl);
  return url;
}

export async function clearMyPhoto(userId: string, oldUrl: string | null) {
  await updateProfile(userId, { photo_url: null });
  await removeStoredPhoto(oldUrl);
}

async function removeStoredPhoto(url: string | null) {
  const marker = '/storage/v1/object/public/avatars/';
  if (!url?.includes(marker)) return;
  // Best effort: a leftover old photo costs a little space, never a wrong face.
  await db.storage.from('avatars').remove([url.split(marker)[1]]);
}

// My routine ---------------------------------------------------------------

export async function getBlocks(userId: string): Promise<Block[]> {
  return must(await db.from('blocks').select('*').eq('user_id', userId).order('position').order('starts'));
}

async function saveBlocks(userId: string, next: Omit<Block, 'user_id'>[], removedIds: string[]) {
  if (removedIds.length) must(await db.from('blocks').delete().in('id', removedIds));
  const rows = next.map((b, position) => ({ ...b, position, user_id: userId }));
  const fresh = rows.filter((b) => b.id.startsWith('new-')).map(({ id: _id, ...rest }) => rest);
  const old = rows.filter((b) => !b.id.startsWith('new-'));
  if (old.length) must(await db.from('blocks').upsert(old));
  if (fresh.length) must(await db.from('blocks').insert(fresh));
}

const STARTER_BLOCKS: Omit<Block, 'id' | 'user_id'>[] = [
  { name: 'Morning', starts: '06:00', ends: '06:15', position: 0, tasks: ['Set the day\'s aim'] },
  { name: 'Study', starts: '07:00', ends: '16:00', position: 1, tasks: [] },
  { name: 'Build', starts: '16:00', ends: '20:00', position: 2, tasks: [] },
  { name: 'Practice', starts: '20:00', ends: '23:30', position: 3, tasks: [] },
  { name: 'Review', starts: '23:30', ends: '23:59', position: 4, tasks: ['Evening review'] },
];

export async function addStarterBlocks(userId: string) {
  must(await db.from('blocks').insert(STARTER_BLOCKS.map((b) => ({ ...b, user_id: userId }))));
}

/**
 * Saves my routine, then brings the change into today and any later day I already opened,
 * so new blocks and tasks show at once. Days before today keep what they recorded.
 * Returns how many open days changed.
 */
export async function saveRoutine(userId: string, today: string, before: Block[], next: Omit<Block, 'user_id'>[], removedIds: string[]): Promise<number> {
  await saveBlocks(userId, next, removedIds);
  const after = await getBlocks(userId);
  // Brand-new blocks get their ids on save; until then they are matched by name.
  const days = must(await db.from('days').select('id').eq('user_id', userId).gte('date', today)) as { id: string }[];
  let changed = 0;
  for (const { id } of days) {
    const full = await loadDayById(id);
    const plan = planRoutineChange(before, after, removedIds, full.blocks, full.tasks);
    if (planIsEmpty(plan)) continue;
    changed++;
    for (const b of plan.changeBlocks) {
      must(await db.from('day_blocks').update({ name: b.name, starts: b.starts, ends: b.ends, position: b.position }).eq('id', b.id));
    }
    if (plan.removeTasks.length) must(await db.from('tasks').delete().in('id', plan.removeTasks));
    if (plan.removeBlocks.length) must(await db.from('day_blocks').delete().in('id', plan.removeBlocks));
    for (const b of plan.addBlocks) {
      const made = must(
        await db.from('day_blocks').insert({ day_id: id, name: b.name, starts: b.starts, ends: b.ends, position: b.position }).select('id').single(),
      ) as { id: string };
      plan.addTasks.push(...b.tasks.map((text, i) => ({ blockId: made.id, text, position: i + 1 })));
    }
    if (plan.addTasks.length) {
      must(await db.from('tasks').insert(plan.addTasks.map((t) => ({ day_id: id, day_block_id: t.blockId, text: t.text, position: t.position }))));
    }
  }
  return changed;
}

// Days ---------------------------------------------------------------------

/** My own day; created from my routine the first time it is opened. */
export async function openMyDay(date: string): Promise<FullDay> {
  const id = must(await db.rpc('open_day', { d: date })) as string;
  return loadDayById(id);
}

async function loadDayById(id: string): Promise<FullDay> {
  const [day, blocks, tasks] = await Promise.all([
    db.from('days').select('*').eq('id', id).single(),
    db.from('day_blocks').select('*').eq('day_id', id).order('position').order('starts'),
    db.from('tasks').select('*').eq('day_id', id).order('position'),
  ]);
  return { day: must(day) as Day, blocks: must(blocks) as DayBlock[], tasks: must(tasks) as Task[] };
}

/** Someone's day as recorded; null when there is no record or it is not shared. */
export async function readDay(userId: string, date: string): Promise<FullDay | null> {
  const day = must(await db.from('days').select('id').eq('user_id', userId).eq('date', date).maybeSingle()) as { id: string } | null;
  return day ? loadDayById(day.id) : null;
}

export async function saveReview(dayId: string, patch: Partial<Pick<Day, 'missed' | 'fix' | 'tomorrow'>>) {
  must(await db.from('days').update(patch).eq('id', dayId));
}

export async function addTask(dayId: string, blockId: string, text: string, position: number): Promise<Task> {
  return must(await db.from('tasks').insert({ day_id: dayId, day_block_id: blockId, text, position }).select('*').single());
}

export async function updateTask(id: string, patch: Partial<Pick<Task, 'text' | 'status' | 'note' | 'effort_size'>>) {
  must(await db.from('tasks').update(patch).eq('id', id));
}

export async function deleteTask(id: string) {
  must(await db.from('tasks').delete().eq('id', id));
}


// Totals for team, week and month ----------------------------------------

export async function dayTotals(userIds: string[], from: string, to: string): Promise<DayTotal[]> {
  if (!userIds.length) return [];
  return must(await db.from('day_totals').select('*').in('user_id', userIds).gte('date', from).lte('date', to));
}

export async function blockTotals(userIds: string[], from: string, to: string): Promise<BlockTotal[]> {
  if (!userIds.length) return [];
  return must(
    await db.from('block_totals').select('*').in('user_id', userIds).gte('date', from).lte('date', to).order('position').order('starts'),
  );
}

/** The evening reviews of the given people on one date (only those shared with me come back). */
export async function reviewsOn(userIds: string[], date: string): Promise<Pick<Day, 'user_id' | 'missed' | 'fix' | 'tomorrow'>[]> {
  if (!userIds.length) return [];
  return must(await db.from('days').select('user_id,missed,fix,tomorrow').in('user_id', userIds).eq('date', date));
}

export async function getWeekGoals(userId: string, weekStart: string): Promise<string> {
  const row = must(await db.from('week_goals').select('goals').eq('user_id', userId).eq('week_start', weekStart).maybeSingle()) as
    | { goals: string }
    | null;
  return row?.goals ?? '';
}

export async function saveWeekGoals(userId: string, weekStart: string, goals: string) {
  must(await db.from('week_goals').upsert({ user_id: userId, week_start: weekStart, goals }));
}

export async function getMonthGoals(userId: string, monthStart: string): Promise<string> {
  const row = must(await db.from('month_goals').select('goals').eq('user_id', userId).eq('month_start', monthStart).maybeSingle()) as
    | { goals: string }
    | null;
  return row?.goals ?? '';
}

export async function saveMonthGoals(userId: string, monthStart: string, goals: string) {
  must(await db.from('month_goals').upsert({ user_id: userId, month_start: monthStart, goals }));
}

// The Board ------------------------------------------------------------------

/** The team's latest lines and replies, newest first. */
export async function boardPosts(teamId: string): Promise<Post[]> {
  const current = await db.from('posts').select('id,team_id,user_id,date,kind,body,parent_id,reply_to_id,people,topics,created_at,edited_at').eq('team_id', teamId).order('created_at', { ascending: false }).limit(300);
  if (!current.error) return current.data as Post[];
  if (!isMissingColumn(current.error, 'reply_to_id')) throw new Error(current.error.message);
  const legacy = must(await db.from('posts').select('id,team_id,user_id,date,kind,body,parent_id,people,topics,created_at,edited_at').eq('team_id', teamId).order('created_at', { ascending: false }).limit(300)) as Omit<Post, 'reply_to_id'>[];
  return legacy.map((post) => ({ ...post, reply_to_id: post.kind === 'reply' ? post.parent_id : null }));
}

export async function boardPins(teamId: string): Promise<Pin[]> {
  return must(await db.from('post_pins').select('id,post_id,team_id,pinned_by,pinned_at').eq('team_id', teamId).order('pinned_at', { ascending: false }));
}

export async function boardReactions(postIds: string[]): Promise<Reaction[]> {
  if (!postIds.length) return [];
  return must(await db.from('post_reactions').select('id,post_id,user_id,kind').in('post_id', postIds));
}

/** Lines (not replies) the team wrote for one day, oldest first. */
export async function teamLinesOn(teamId: string, date: string): Promise<Post[]> {
  return must(
    await db.from('posts').select('id,team_id,user_id,date,kind,body,parent_id,people,topics,created_at,edited_at').eq('team_id', teamId).eq('date', date).is('parent_id', null).order('created_at'),
  );
}

/** One person's lines for one day, oldest first. */
export async function linesOn(userId: string, date: string): Promise<Post[]> {
  return must(
    await db.from('posts').select('id,team_id,user_id,date,kind,body,parent_id,people,topics,created_at,edited_at').eq('user_id', userId).eq('date', date).is('parent_id', null).order('created_at'),
  );
}

export async function addPost(p: { team_id: string; date: string; kind: PostKind; body: string; parent_id?: string | null; reply_to_id?: string | null; people?: string[]; topics?: string[] }): Promise<Post> {
  const current = await db.from('posts').insert(p).select('*').single();
  if (!current.error) return current.data as Post;
  if (!p.reply_to_id || !isMissingColumn(current.error, 'reply_to_id')) throw new Error(current.error.message);
  const { reply_to_id, ...legacyPayload } = p;
  const legacy = must(await db.from('posts').insert(legacyPayload).select('*').single()) as Post;
  return { ...legacy, reply_to_id };
}

export async function editPost(id: string, patch: Pick<Post, 'body' | 'people' | 'topics'>): Promise<Post> {
  return must(await db.from('posts').update(patch).eq('id', id).select('*').single());
}

export async function deletePost(id: string) {
  must(await db.from('posts').delete().eq('id', id));
}

export async function pinPost(postId: string, teamId: string) {
  must(await db.from('post_pins').insert({ post_id: postId, team_id: teamId }));
}

export async function unpinPost(postId: string) {
  must(await db.from('post_pins').delete().eq('post_id', postId));
}

export async function react(postId: string, userId: string, kind: ReactionKind) {
  must(await db.from('post_reactions').upsert(
    { post_id: postId, user_id: userId, kind },
    { onConflict: 'post_id,user_id,kind', ignoreDuplicates: true },
  ));
}

export async function unreact(postId: string, userId: string, kind: ReactionKind) {
  must(await db.from('post_reactions').delete().eq('post_id', postId).eq('user_id', userId).eq('kind', kind));
}

// Notifications ------------------------------------------------------------

export async function getNotifications(): Promise<AppNotification[]> {
  const current = await db
    .from('notifications')
    .select('id,recipient_id,actor_id,post_id,kind,created_at,read_at,actor:profiles!notifications_actor_id_fkey(id,name,username,colour,photo_url,avatar),post:posts(id,body,kind,parent_id,reply_to_id)')
    .order('created_at', { ascending: false })
    .limit(50);
  let rows: unknown = current.data;
  if (current.error) {
    if (!isMissingColumn(current.error, 'username') && !isMissingColumn(current.error, 'reply_to_id')) throw new Error(current.error.message);
    rows = must(await db
      .from('notifications')
      .select('id,recipient_id,actor_id,post_id,kind,created_at,read_at,actor:profiles!notifications_actor_id_fkey(id,name,colour,photo_url,avatar),post:posts(id,body,kind,parent_id)')
      .order('created_at', { ascending: false })
      .limit(50));
  }
  return (rows as unknown as (Omit<AppNotification, 'actor' | 'post'> & {
    actor: (Omit<NonNullable<AppNotification['actor']>, 'username'> & { username?: string }) | (Omit<NonNullable<AppNotification['actor']>, 'username'> & { username?: string })[] | null;
    post: (Omit<NonNullable<AppNotification['post']>, 'reply_to_id'> & { reply_to_id?: string | null }) | (Omit<NonNullable<AppNotification['post']>, 'reply_to_id'> & { reply_to_id?: string | null })[] | null;
  })[]).map((n) => {
    const actor = Array.isArray(n.actor) ? n.actor[0] ?? null : n.actor;
    const post = Array.isArray(n.post) ? n.post[0] ?? null : n.post;
    return {
      ...n,
      actor: actor ? { ...actor, username: actor.username ?? defaultUsername(actor.id, actor.name) } : null,
      post: post ? { ...post, reply_to_id: post.reply_to_id ?? (post.kind === 'reply' ? post.parent_id : null) } : null,
    };
  });
}

export async function markNotificationRead(id: string) {
  must(await db.from('notifications').update({ read_at: new Date().toISOString() }).eq('id', id));
}

export async function markAllNotificationsRead() {
  must(await db.from('notifications').update({ read_at: new Date().toISOString() }).is('read_at', null));
}

// Task reminders -----------------------------------------------------------

export async function saveTaskReminderSubscription(userId: string, subscription: PushSubscriptionJSON, timezone: string) {
  if (!subscription.endpoint || !subscription.keys?.auth || !subscription.keys.p256dh) throw new Error('The browser returned an incomplete push subscription.');
  must(await db.from('task_reminder_subscriptions').upsert({
    user_id: userId,
    endpoint: subscription.endpoint,
    subscription,
    timezone,
    task_reminders_enabled: true,
  }, { onConflict: 'endpoint' }));
}

export async function saveTeamActivitySubscription(userId: string, subscription: PushSubscriptionJSON, timezone: string) {
  if (!subscription.endpoint || !subscription.keys?.auth || !subscription.keys.p256dh) throw new Error('The browser returned an incomplete push subscription.');
  const existing = must(await db.from('task_reminder_subscriptions')
    .select('task_reminders_enabled')
    .eq('endpoint', subscription.endpoint)
    .maybeSingle()) as { task_reminders_enabled: boolean } | null;
  must(await db.from('task_reminder_subscriptions').upsert({
    user_id: userId,
    endpoint: subscription.endpoint,
    subscription,
    timezone,
    task_reminders_enabled: existing?.task_reminders_enabled ?? false,
    team_activity_enabled: true,
  }, { onConflict: 'endpoint' }));
}

export type PushNotificationPreferences = {
  taskRemindersEnabled: boolean;
  teamActivityEnabled: boolean;
};

export async function getPushNotificationPreferences(endpoint: string, timezone: string): Promise<PushNotificationPreferences> {
  const row = must(await db.from('task_reminder_subscriptions')
    .select('id,timezone,task_reminders_enabled,team_activity_enabled')
    .eq('endpoint', endpoint)
    .maybeSingle()) as {
      id: string;
      timezone: string;
      task_reminders_enabled: boolean;
      team_activity_enabled: boolean;
    } | null;
  if (!row) return { taskRemindersEnabled: false, teamActivityEnabled: false };
  if (row.timezone !== timezone) must(await db.from('task_reminder_subscriptions').update({ timezone }).eq('id', row.id));
  return {
    taskRemindersEnabled: row.task_reminders_enabled,
    teamActivityEnabled: row.team_activity_enabled,
  };
}

export async function setPushNotificationChannel(
  endpoint: string,
  channel: 'task_reminders_enabled' | 'team_activity_enabled',
  enabled: boolean,
): Promise<boolean> {
  must(await db.from('task_reminder_subscriptions').update({ [channel]: enabled }).eq('endpoint', endpoint));
  const row = must(await db.from('task_reminder_subscriptions')
    .select('id,task_reminders_enabled,team_activity_enabled')
    .eq('endpoint', endpoint)
    .maybeSingle()) as { id: string; task_reminders_enabled: boolean; team_activity_enabled: boolean } | null;
  if (!row) return false;
  if (!row.task_reminders_enabled && !row.team_activity_enabled) {
    await removeTaskReminderSubscription(endpoint);
    return false;
  }
  return true;
}

export async function replacePushSubscription(
  userId: string,
  previousEndpoint: string,
  subscription: PushSubscriptionJSON,
  timezone: string,
) {
  if (!subscription.endpoint || !subscription.keys?.auth || !subscription.keys.p256dh) throw new Error('The browser returned an incomplete push subscription.');
  const previous = must(await db.from('task_reminder_subscriptions')
    .select('task_reminders_enabled,team_activity_enabled')
    .eq('endpoint', previousEndpoint)
    .maybeSingle()) as { task_reminders_enabled: boolean; team_activity_enabled: boolean } | null;
  if (previous?.task_reminders_enabled || previous?.team_activity_enabled) {
    must(await db.from('task_reminder_subscriptions').upsert({
      user_id: userId,
      endpoint: subscription.endpoint,
      subscription,
      timezone,
      task_reminders_enabled: previous.task_reminders_enabled,
      team_activity_enabled: previous.team_activity_enabled,
    }, { onConflict: 'endpoint' }));
  }
  if (previousEndpoint !== subscription.endpoint) await removeTaskReminderSubscription(previousEndpoint);
}

export async function removeTaskReminderSubscription(endpoint: string) {
  must(await db.from('task_reminder_subscriptions').delete().eq('endpoint', endpoint));
}

export async function sendTaskReminderTest(endpoint: string): Promise<void> {
  const { data, error } = await db.functions.invoke<{ sent: boolean }>('send-task-reminder-test', { body: { endpoint } });
  if (error) {
    if (error.name === 'FunctionsFetchError') {
      throw new Error('Could not reach the test sender. Confirm send-task-reminder-test is deployed in this Supabase project and accepts OPTIONS requests.');
    }
    const context = (error as { context?: unknown }).context;
    if (context instanceof Response) {
      const body = await context.json().catch(() => null) as { error?: string } | null;
      if (body?.error) throw new Error(body.error);
      if (context.status === 404) throw new Error('The test sender is not deployed in Supabase yet.');
    }
    throw new Error(error.message);
  }
  if (!data?.sent) throw new Error('The test notification was not sent.');
}

// Carrying unfinished tasks over --------------------------------------------

export interface Unfinished {
  text: string;
  note: string;
  block: string;
  effort_size: Task['effort_size'];
}

/** Tasks I left not done on a date, with the name of their block. */
export async function unfinishedOn(userId: string, date: string): Promise<Unfinished[]> {
  const day = must(await db.from('days').select('id').eq('user_id', userId).eq('date', date).maybeSingle()) as { id: string } | null;
  if (!day) return [];
  const [tasks, blocks] = await Promise.all([
    db.from('tasks').select('text,note,status,day_block_id,position,effort_size').eq('day_id', day.id).neq('status', 'done').order('position'),
    db.from('day_blocks').select('id,name').eq('day_id', day.id),
  ]);
  const names = new Map((must(blocks) as { id: string; name: string }[]).map((b) => [b.id, b.name]));
  return (must(tasks) as (Pick<Task, 'text' | 'note' | 'day_block_id' | 'effort_size'> & { status: Status })[]).map((t) => ({
    text: t.text,
    note: t.note,
    block: names.get(t.day_block_id) ?? '',
    effort_size: t.effort_size,
  }));
}

/** Copies tasks into my day: into the block with the same name, else the first block. Returns the new tasks. */
export async function bringOver(full: FullDay, items: Unfinished[]): Promise<Task[]> {
  if (!full.blocks.length || !items.length) return [];
  const byName = new Map(full.blocks.map((b) => [b.name.trim().toLowerCase(), b.id]));
  const rows = items.map((t, i) => ({
    day_id: full.day.id,
    day_block_id: byName.get(t.block.trim().toLowerCase()) ?? full.blocks[0].id,
    text: t.text,
    note: t.note,
    effort_size: t.effort_size,
    position: 100 + i,
  }));
  return must(await db.from('tasks').insert(rows).select('*')) as Task[];
}

// Bringing days from the first design --------------------------------------

/** Adds each old day that has no record yet. Days already in the app are left alone. */
export async function importDays(userId: string, days: ImportedDay[], goals: { week: string; goals: string }[]) {
  let added = 0;
  for (const d of days) {
    const exists = must(await db.from('days').select('id').eq('user_id', userId).eq('date', d.date).maybeSingle());
    if (exists) continue;
    const day = must(
      await db.from('days').insert({ user_id: userId, date: d.date, missed: d.missed, fix: d.fix, tomorrow: d.tomorrow }).select('id').single(),
    ) as { id: string };
    for (const b of d.blocks) {
      const block = must(
        await db.from('day_blocks').insert({ day_id: day.id, user_id: userId, name: b.name, starts: b.starts, ends: b.ends, position: b.position }).select('id').single(),
      ) as { id: string };
      if (b.tasks.length) {
        must(
          await db.from('tasks').insert(
            b.tasks.map((t, i) => ({ day_id: day.id, day_block_id: block.id, user_id: userId, text: t.text, status: t.status, note: t.note, position: i })),
          ),
        );
      }
    }
    added++;
  }
  for (const g of goals) {
    const have = await getWeekGoals(userId, g.week);
    if (!have) await saveWeekGoals(userId, g.week, g.goals);
  }
  return added;
}
