/** Small, optional haptic cues. Unsupported devices and reduced-motion users get silence. */
export type HapticKind = 'tap' | 'success' | 'error' | 'notification';

const PATTERN: Record<HapticKind, number | number[]> = {
  tap: 8,
  success: [8, 28, 12],
  error: [16, 36, 16],
  notification: [10, 34, 10],
};

export function haptic(kind: HapticKind = 'tap') {
  if (typeof window === 'undefined' || !navigator.vibrate) return;
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  navigator.vibrate(PATTERN[kind]);
}
