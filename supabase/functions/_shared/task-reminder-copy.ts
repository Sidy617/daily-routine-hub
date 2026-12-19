export type ReminderTask = {
  text: string;
  status: 'todo' | 'half' | 'done';
};

export type TaskReminder = {
  messageKey: string;
  title: string;
  body: string;
};

type ReminderCopyInput = {
  userId: string;
  localDate: string;
  blockId: string;
  blockName: string;
  tasks: ReminderTask[];
  recentMessageKeys: string[];
};

const MESSAGE_KEYS = ['up_next', 'start_one', 'block_count', 'one_step'] as const;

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

function chooseMessageKey(input: ReminderCopyInput): (typeof MESSAGE_KEYS)[number] {
  const recent = input.recentMessageKeys;
  const unseen = MESSAGE_KEYS.filter((key) => !recent.includes(key));
  if (unseen.length) {
    const seed = `${input.userId}:${input.localDate}:${input.blockId}`;
    return unseen[stableHash(seed) % unseen.length];
  }

  // recentMessageKeys is ordered newest first, so choose the least recently used copy.
  return MESSAGE_KEYS.reduce((oldest, candidate) =>
    recent.lastIndexOf(candidate) > recent.lastIndexOf(oldest) ? candidate : oldest,
  );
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
  const copy: Record<(typeof MESSAGE_KEYS)[number], string> = {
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
