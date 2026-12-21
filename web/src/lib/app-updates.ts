export type AppUpdate = {
  id: string;
  title: string;
  summary: string;
  date: string;
};

export const APP_UPDATES: AppUpdate[] = [
  {
    id: 'team-activity-notifications-2026-12-21',
    title: 'Team activity in your bell',
    summary: 'New posts, replies and tags appear in the bell. Browser pushes are optional.',
    date: '21 Dec 2026',
  },
  {
    id: 'threaded-board-replies-2026-12-20',
    title: 'Reply to a specific comment',
    summary: 'Reply directly to a Board comment and keep the thread connected.',
    date: '20 Dec 2026',
  },
  {
    id: 'seasonal-christmas-theme-2026-12-16',
    title: 'A seasonal Christmas theme',
    summary: 'Enjoy time-aware winter scenes, gentle snowfall and a little festive detail.',
    date: '16 Dec 2026',
  },
  {
    id: 'weekly-recap-story-2026-12-07',
    title: 'Your week, in a recap',
    summary: 'Look back on completed tasks and the patterns in your week with an animated recap.',
    date: '7 Dec 2026',
  },
  {
    id: 'task-effort-size-2026-12-07',
    title: 'Add an effort size to tasks',
    summary: 'Mark a task Small, Medium or Large when you want to plan by effort.',
    date: '7 Dec 2026',
  },
];

function seenKey(userId: string): string {
  return `simulation-routine:seen-app-updates:${userId}`;
}

export function readSeenAppUpdateIds(userId: string): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(seenKey(userId)) ?? '[]');
    return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

export function saveSeenAppUpdateIds(userId: string, ids: string[]): void {
  try {
    localStorage.setItem(seenKey(userId), JSON.stringify([...new Set(ids)]));
  } catch {
    // Feature announcements remain available when local storage is unavailable.
  }
}
