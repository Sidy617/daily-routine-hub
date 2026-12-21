import type { Profile } from './types';

/** Can I see this person's days? Always my own; others only when they share. */
export const canSee = (p: Profile, me: Profile) => p.id === me.id || p.share_progress === true;

export function defaultUsername(id: string, name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9._]+/g, '.')
    .replace(/^\.+|\.+$/g, '')
    .slice(0, 17);
  return `${base || 'member'}.${id.replace(/-/g, '').slice(0, 12)}`;
}

/** A readable mention label; the stable database username stays private to the app. */
export function mentionHandle(person: Pick<Profile, 'name'>): string {
  return person.name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9._]+/g, '.')
    .replace(/^\.+|\.+$/g, '')
    .slice(0, 30) || 'member';
}
