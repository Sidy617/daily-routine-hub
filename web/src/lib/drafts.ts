const DRAFT_MAX_AGE = 30 * 24 * 60 * 60 * 1000;

interface StoredDraft<T> {
  savedAt: number;
  value: T;
}

export function draftKey(...parts: string[]): string {
  return `daily-routine:draft:${parts.map(encodeURIComponent).join(':')}`;
}

/** Read a draft saved on this device. Drafts expire after 30 days. */
export function readDraft<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const stored = JSON.parse(raw) as StoredDraft<T>;
    if (!stored || typeof stored.savedAt !== 'number' || !('value' in stored)) return fallback;
    if (Date.now() - stored.savedAt > DRAFT_MAX_AGE) {
      localStorage.removeItem(key);
      return fallback;
    }
    return stored.value;
  } catch {
    return fallback;
  }
}

/** Save synchronously so a tab close immediately after typing does not lose the draft. */
export function writeDraft<T>(key: string, value: T): void {
  try {
    localStorage.setItem(key, JSON.stringify({ savedAt: Date.now(), value } satisfies StoredDraft<T>));
  } catch {
    // Keep editing usable when storage is unavailable or full.
  }
}

export function clearDraft(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    // Storage may be unavailable in a private browsing context.
  }
}
