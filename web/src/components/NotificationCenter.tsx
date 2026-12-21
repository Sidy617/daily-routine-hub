import { useEffect, useRef, useState } from 'react';
import { AtSign, Bell, CheckCheck, MessageCircle, MessageSquare } from 'lucide-react';
import { getNotifications, markAllNotificationsRead, markNotificationRead } from '@/lib/api';
import { APP_UPDATES, readSeenAppUpdateIds, saveSeenAppUpdateIds } from '@/lib/app-updates';
import { clock, toISO } from '@/lib/dates';
import { haptic } from '@/lib/haptics';
import { go, useLoad } from '@/lib/hooks';
import { useLiveTables } from '@/lib/live';
import { mentionHandle } from '@/lib/people';
import type { AppNotification } from '@/lib/types';
import { Avatar } from './Avatar';
import { Button } from './ui/button';
import { Sheet } from './ui/sheet';
import { toast } from './ui/toast';

function relativeTime(value: string) {
  const seconds = Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 1000));
  if (seconds < 60) return 'Just now';
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
  if (seconds < 86_400) return `${Math.floor(seconds / 3600)}h`;
  if (toISO(new Date(value)) === toISO(new Date())) return clock(value);
  return new Date(value).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

function titleFor(n: AppNotification) {
  const name = n.actor ? `@${mentionHandle(n.actor)}` : 'Someone';
  if (n.kind === 'tag') return `${name} tagged you`;
  if (n.kind === 'reply') return `${name} replied to your comment`;
  return `${name} posted to the Board`;
}

export function NotificationCenter({ userId }: { userId: string }) {
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<'activity' | 'whats-new'>('activity');
  const [seenUpdateIds, setSeenUpdateIds] = useState(() => readSeenAppUpdateIds(userId));
  const { data, error, reload, setData } = useLoad(getNotifications, []);
  useLiveTables(['notifications'], reload);
  const primed = useRef(false);
  const known = useRef(new Set<string>());

  useEffect(() => {
    if (!data) return;
    if (primed.current && data.some((n) => !known.current.has(n.id) && !n.read_at)) haptic('notification');
    known.current = new Set(data.map((n) => n.id));
    primed.current = true;
  }, [data]);

  const unread = data?.filter((n) => !n.read_at).length ?? 0;
  const unseenUpdates = APP_UPDATES.filter((update) => !seenUpdateIds.includes(update.id));
  const unreadTotal = unread + unseenUpdates.length;

  function openWhatsNew() {
    setView('whats-new');
    const nextSeen = [...new Set([...seenUpdateIds, ...APP_UPDATES.map((update) => update.id)])];
    setSeenUpdateIds(nextSeen);
    saveSeenAppUpdateIds(userId, nextSeen);
  }

  async function openNotification(n: AppNotification) {
    if (!n.read_at) {
      try {
        await markNotificationRead(n.id);
        setData((all) => all?.map((x) => (x.id === n.id ? { ...x, read_at: new Date().toISOString() } : x)) ?? null);
      } catch {
        toast('Could not mark that notification read.', true);
      }
    }
    setOpen(false);
    const postId = n.kind === 'reply' && n.post?.parent_id ? n.post.parent_id : n.post_id;
    go(`/team/board/${postId}`);
  }

  async function markAll() {
    if (!unread) return;
    try {
      await markAllNotificationsRead();
      setData((all) => all?.map((n) => ({ ...n, read_at: n.read_at ?? new Date().toISOString() })) ?? null);
      haptic('success');
    } catch {
      toast('Could not mark notifications read.', true);
    }
  }

  return (
    <>
      <Button
        variant="glass"
        size="icon"
        aria-label={unreadTotal ? `${unreadTotal} unread updates` : 'Notifications'}
        className="fixed right-4 bottom-[calc(5.5rem+env(safe-area-inset-bottom,0px))] z-40 lg:right-6 lg:bottom-6"
        onClick={() => setOpen(true)}
      >
        <Bell />
        {unreadTotal > 0 && (
          <span className="absolute -top-1 -right-1 grid min-w-4 place-items-center rounded-full bg-tint-fill px-1 text-cap font-bold leading-4 text-tint-ink">
            {unreadTotal > 9 ? '9+' : unreadTotal}
          </span>
        )}
      </Button>
      <Sheet
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) setView('activity');
        }}
        title="Notifications"
        right={
          view === 'activity' ? (
            <Button variant="plain" size="bare" className="font-semibold" disabled={!unread} onClick={markAll}>
              <CheckCheck /> Mark all read
            </Button>
          ) : undefined
        }
      >
        <div role="tablist" aria-label="Notification sections" className="mb-3 grid grid-cols-2 gap-2">
          <button
            type="button"
            id="notification-activity-tab"
            role="tab"
            aria-controls="notification-activity-panel"
            aria-selected={view === 'activity'}
            onClick={() => setView('activity')}
            className={`flex min-h-10 items-center justify-center gap-2 rounded-full px-3 text-sub font-semibold transition-colors ${view === 'activity' ? 'bg-tint-fill text-tint-ink' : 'bg-fill text-ink-2 hover:text-ink'}`}
          >
            Activity
            {unread > 0 && <span className="text-cap">{unread > 9 ? '9+' : unread}</span>}
          </button>
          <button
            type="button"
            id="notification-whats-new-tab"
            role="tab"
            aria-controls="notification-whats-new-panel"
            aria-selected={view === 'whats-new'}
            onClick={openWhatsNew}
            className={`flex min-h-10 items-center justify-center gap-2 rounded-full px-3 text-sub font-semibold transition-colors ${view === 'whats-new' ? 'bg-tint-fill text-tint-ink' : 'bg-fill text-ink-2 hover:text-ink'}`}
          >
            What's new
            {unseenUpdates.length > 0 && <span className="text-cap">{unseenUpdates.length}</span>}
          </button>
        </div>
        <div
          role="tabpanel"
          id={view === 'whats-new' ? 'notification-whats-new-panel' : 'notification-activity-panel'}
          aria-labelledby={view === 'whats-new' ? 'notification-whats-new-tab' : 'notification-activity-tab'}
        >
          {view === 'whats-new' ? (
            APP_UPDATES.length ? (
              <ul className="space-y-2">
                {APP_UPDATES.map((update) => (
                  <li key={update.id} className="glass rounded-card p-4">
                    <div className="flex items-baseline justify-between gap-3">
                      <h3 className="title-case text-body font-semibold text-ink">{update.title}</h3>
                      <time className="shrink-0 text-cap text-ink-2">{update.date}</time>
                    </div>
                    <p className="mt-1 text-sub text-ink-2">{update.summary}</p>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="py-8 text-center text-sub text-ink-2">No new features right now.</p>
            )
          ) : error ? (
            <div className="py-5 text-center">
              <p className="text-sub text-ink-2">Could not load notifications.</p>
              <Button variant="plain" size="bare" className="mt-2 font-semibold" onClick={reload}>
                Try again
              </Button>
            </div>
          ) : !data ? (
            <div className="h-32 animate-pulse rounded-card bg-fill" role="status" aria-label="Loading notifications" />
          ) : data.length === 0 ? (
            <p className="py-8 text-center text-sub text-ink-2">No notifications yet.</p>
          ) : (
            <ul className="-mx-4 divide-y divide-line">
              {data.map((n) => (
                <li key={n.id}>
                  <button type="button" onClick={() => openNotification(n)} className="flex w-full items-start gap-3 px-4 py-3 text-left transition-colors hover:bg-fill/70 active:bg-fill">
                    <span className="relative mt-0.5">
                      <Avatar person={n.actor ?? { name: '?', colour: 'var(--tint)' }} size={38} />
                      <span className="absolute -right-1 -bottom-1 grid size-5 place-items-center rounded-full bg-fill ring-2 ring-[var(--glass-strong)]">
                        {n.kind === 'tag' ? <AtSign className="size-3.5 text-tint" /> : n.kind === 'post' ? <MessageSquare className="size-3.5 text-tint" /> : <MessageCircle className="size-3.5 text-tint" />}
                      </span>
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-baseline justify-between gap-2">
                        <span className="title-case truncate text-body font-semibold">{titleFor(n)}</span>
                        <span className="tabular shrink-0 text-cap text-ink-2">{relativeTime(n.created_at)}</span>
                      </span>
                      <span className="mt-0.5 block truncate text-sub text-ink-2">{n.post?.body ?? 'This line is no longer available.'}</span>
                    </span>
                    {!n.read_at && <span className="mt-2 size-2 shrink-0 rounded-full bg-tint" aria-label="Unread" />}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </Sheet>
    </>
  );
}
