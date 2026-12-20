export type ReminderTask = {
  text: string;
  status: 'todo' | 'half' | 'done';
};

export type ReminderMessageKey = 'up_next' | 'start_one' | 'block_count' | 'one_step';

export type ReminderDeliveryHistory = {
  messageKey: ReminderMessageKey;
  createdAt: string;
  sentAt: string | null;
  rewardedAt: string | null;
  countsAsOutcome?: boolean;
};

export type ReminderActivityBlock = {
  id: string;
  name: string;
  starts: string;
  ends: string;
  position: number;
};

export type ReminderActivityTask = ReminderTask & {
  id: string;
  dayBlockId: string;
  position: number;
};

export type NextReminderActivity = {
  block: ReminderActivityBlock;
  tasks: ReminderActivityTask[];
};

export type TaskReminder = {
  messageKey: ReminderMessageKey;
  title: string;
  body: string;
};

type ReminderCopyInput = {
  userId: string;
  localDate: string;
  blockId: string;
  blockName: string;
  tasks: ReminderTask[];
  recentDeliveries: ReminderDeliveryHistory[];
  now?: string;
};

const MESSAGE_KEYS: ReminderMessageKey[] = ['up_next', 'start_one', 'block_count', 'one_step'];
const OUTCOME_WINDOW_MS = 2 * 60 * 60 * 1000;
const NOVELTY_RECOVERY_MS = 14 * 24 * 60 * 60 * 1000;
const NOVELTY_FLOOR = 0.35;

export function findNextReminderActivity(
  blocks: ReminderActivityBlock[],
  tasks: ReminderActivityTask[],
  currentMinute: string,
): NextReminderActivity | null {
  const orderedBlocks = [...blocks].sort((a, b) =>
    a.starts.localeCompare(b.starts) || a.position - b.position,
  );
  const active = orderedBlocks.filter((block) =>
    block.starts.slice(0, 5) <= currentMinute && block.ends.slice(0, 5) > currentMinute,
  );
  const upcoming = orderedBlocks.filter((block) => block.starts.slice(0, 5) > currentMinute);

  for (const block of [...active, ...upcoming]) {
    const pending = tasks
      .filter((task) => task.dayBlockId === block.id && task.status !== 'done' && task.text.trim())
      .sort((a, b) => a.position - b.position);
    if (pending.length) return { block, tasks: pending };
  }
  return null;
}

export function reminderActivityKey(activity: NextReminderActivity): string {
  const signature = JSON.stringify({
    blockId: activity.block.id,
    name: activity.block.name,
    starts: activity.block.starts,
    tasks: activity.tasks.map(({ id, text }) => ({ id, text })),
  });
  return `${activity.block.id}:${stableHash(signature).toString(36)}`;
}

function clip(value: string, maxLength: number): string {
  const text = value.replace(/\s+/g, ' ').trim();
  return text.length > maxLength ? `${text.slice(0, maxLength - 1).trimEnd()}…` : text;
}

function stableHash(value: string): number {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function chooseMessageKey(input: ReminderCopyInput): ReminderMessageKey {
  const now = Date.parse(input.now ?? new Date().toISOString());
  const mature = input.recentDeliveries.filter((delivery) => {
    if (delivery.countsAsOutcome === false) return false;
    if (!delivery.sentAt) return false;
    const sentAt = Date.parse(delivery.sentAt);
    return Number.isFinite(sentAt) && now - sentAt >= OUTCOME_WINDOW_MS;
  });
  const totalMature = mature.length;

  const scored = MESSAGE_KEYS.map((key) => {
    const observed = mature.filter((delivery) => delivery.messageKey === key);
    const wins = observed.filter((delivery) => delivery.rewardedAt !== null).length;
    const count = observed.length;

    // UCB balances observed completion rates with exploration for styles that
    // have little data. New users naturally get an even, exploratory policy.
    const estimatedRate = (wins + 1) / (count + 2);
    const exploration = 0.55 * Math.sqrt(Math.log(totalMature + 2) / (count + 1));

    // Recent repetition reduces a style's score, then its novelty recovers over
    // two weeks. Legacy deliveries with no sent_at still count as seen.
    const lastSeen = input.recentDeliveries
      .filter((delivery) => delivery.messageKey === key)
      .reduce((latest, delivery) => {
        const timestamp = Date.parse(delivery.sentAt ?? delivery.createdAt);
        return Number.isFinite(timestamp) ? Math.max(latest, timestamp) : latest;
      }, Number.NEGATIVE_INFINITY);
    const age = Number.isFinite(lastSeen) ? Math.max(0, now - lastSeen) : NOVELTY_RECOVERY_MS;
    const novelty = NOVELTY_FLOOR + (1 - NOVELTY_FLOOR) * Math.min(1, age / NOVELTY_RECOVERY_MS);

    return { key, score: (estimatedRate + exploration) * novelty };
  });

  const bestScore = Math.max(...scored.map(({ score }) => score));
  const best = scored.filter(({ score }) => Math.abs(score - bestScore) < 1e-9);
  const seed = `${input.userId}:${input.localDate}:${input.blockId}`;
  return best[stableHash(seed) % best.length].key;
}

export function createTaskReminder(input: ReminderCopyInput): TaskReminder | null {
  const tasks = input.tasks
    .filter((task) => task.status !== 'done')
    .map((task) => clip(task.text, 72))
    .filter(Boolean);
  if (!tasks.length) return null;

  const taskList = `${tasks.slice(0, 3).join(', ')}${tasks.length > 3 ? `, and ${tasks.length - 3} more` : ''}`;
  const firstTask = tasks[0];
  const messageKey = chooseMessageKey(input);
  const copy: Record<ReminderMessageKey, string> = {
    up_next: `Up next: ${taskList}.`,
    start_one: `Start with: ${firstTask}.`,
    block_count: `${tasks.length} unfinished ${tasks.length === 1 ? 'task' : 'tasks'} in this block. Begin with ${firstTask}.`,
    one_step: `One step at a time. Begin with ${firstTask}.`,
  };

  return {
    messageKey,
    title: `Time for ${clip(input.blockName, 80)}`,
    body: clip(copy[messageKey], 180),
  };
}
