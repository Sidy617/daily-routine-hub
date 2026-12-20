import { describe, expect, it } from 'vitest';
import {
  createTaskReminder,
  findNextReminderActivity,
  reminderActivityKey,
  type ReminderActivityBlock,
  type ReminderActivityTask,
  type ReminderDeliveryHistory,
  type ReminderMessageKey,
} from '../../../supabase/functions/_shared/task-reminder-copy';

const now = '2026-12-20T12:00:00.000Z';
const day = 24 * 60 * 60 * 1000;

function delivery(
  messageKey: ReminderMessageKey,
  ageMs: number,
  rewarded: boolean,
): ReminderDeliveryHistory {
  const sentAt = new Date(Date.parse(now) - ageMs).toISOString();
  return {
    messageKey,
    createdAt: sentAt,
    sentAt,
    rewardedAt: rewarded ? new Date(Date.parse(sentAt) + 60 * 60 * 1000).toISOString() : null,
  };
}

const input = (overrides: Partial<Parameters<typeof createTaskReminder>[0]> = {}) => ({
  userId: 'user-1',
  localDate: '2026-12-20',
  blockId: 'block-1',
  blockName: 'Morning planning',
  tasks: [{ text: 'Review the day plan', status: 'todo' as const }],
  recentDeliveries: [],
  now,
  ...overrides,
});

const activityBlock = (overrides: Partial<ReminderActivityBlock> = {}): ReminderActivityBlock => ({
  id: 'block-1',
  name: 'Morning planning',
  starts: '08:00:00',
  ends: '09:00:00',
  position: 0,
  ...overrides,
});

const activityTask = (overrides: Partial<ReminderActivityTask> = {}): ReminderActivityTask => ({
  id: 'task-1',
  dayBlockId: 'block-1',
  text: 'Review the day plan',
  status: 'todo',
  position: 0,
  ...overrides,
});

describe('task reminder copy', () => {
  it('selects the active unfinished activity before upcoming blocks', () => {
    const next = findNextReminderActivity(
      [activityBlock(), activityBlock({ id: 'block-2', name: 'Study', starts: '09:00:00', ends: '10:00:00', position: 1 })],
      [activityTask(), activityTask({ id: 'task-2', dayBlockId: 'block-2', text: 'Read notes', position: 0 })],
      '08:30',
    );

    expect(next?.block.id).toBe('block-1');
    expect(next?.tasks.map((task) => task.text)).toEqual(['Review the day plan']);
  });

  it('moves to the nearest upcoming unfinished activity after the current one is complete', () => {
    const next = findNextReminderActivity(
      [activityBlock(), activityBlock({ id: 'block-2', name: 'Study', starts: '09:00:00', ends: '10:00:00', position: 1 })],
      [activityTask({ status: 'done' }), activityTask({ id: 'task-2', dayBlockId: 'block-2', text: 'Read notes', position: 0 })],
      '08:30',
    );

    expect(next?.block.id).toBe('block-2');
  });

  it('detects when the next activity signature changes', () => {
    const first = findNextReminderActivity([activityBlock()], [activityTask()], '08:30');
    const changed = findNextReminderActivity([activityBlock()], [activityTask({ text: 'Review the updated plan' })], '08:30');

    expect(first).not.toBeNull();
    expect(changed).not.toBeNull();
    expect(reminderActivityKey(first!)).not.toBe(reminderActivityKey(changed!));
  });

  it('skips blocks with no unfinished tasks', () => {
    expect(createTaskReminder(input({ tasks: [] }))).toBeNull();
    expect(createTaskReminder(input({ tasks: [{ text: 'Already done', status: 'done' }] }))).toBeNull();
    expect(createTaskReminder(input({ tasks: [{ text: '   ', status: 'todo' }] }))).toBeNull();
  });

  it('uses the block and unfinished task details in a short reminder', () => {
    const reminder = createTaskReminder(input({
      tasks: [
        { text: 'Review the day plan', status: 'todo' },
        { text: 'Reply to the team', status: 'half' },
        { text: 'Archive old notes', status: 'done' },
      ],
    }));

    expect(reminder).not.toBeNull();
    expect(reminder?.title).toBe('Time for Morning planning');
    expect(reminder?.body.length).toBeLessThanOrEqual(180);
    expect(reminder?.body).toMatch(/Review the day plan/);
    expect(reminder?.body).not.toMatch(/Archive old notes/);
  });

  it('prefers a fresh style when the alternatives were all used recently', () => {
    const recentDeliveries = [
      delivery('up_next', day, false),
      delivery('start_one', day, false),
      delivery('block_count', day, false),
    ];
    const reminder = createTaskReminder(input({ recentDeliveries }));

    expect(reminder?.messageKey).toBe('one_step');
  });

  it('adapts toward styles followed by task completion', () => {
    const keys: ReminderMessageKey[] = ['up_next', 'start_one', 'block_count', 'one_step'];
    const history: ReminderDeliveryHistory[] = [];
    for (const key of keys) {
      for (let index = 0; index < 30; index++) {
        history.push(delivery(key, 20 * day, key === 'up_next' ? index < 26 : index < 3));
      }
    }

    const reminder = createTaskReminder(input({ recentDeliveries: history }));
    expect(reminder?.messageKey).toBe('up_next');
  });

  it('reduces a style again after it has been shown very recently', () => {
    const keys: ReminderMessageKey[] = ['up_next', 'start_one', 'block_count', 'one_step'];
    const history: ReminderDeliveryHistory[] = keys.flatMap((key) => [
      delivery(key, 20 * day, true),
      delivery(key, 20 * day, false),
      delivery(key, 20 * day, true),
      delivery(key, 20 * day, false),
    ]);
    history.push(delivery('up_next', 60 * 60 * 1000, false));

    const reminder = createTaskReminder(input({ recentDeliveries: history }));
    expect(reminder?.messageKey).not.toBe('up_next');
  });

  it('shows only three task names before reporting the remainder', () => {
    const recentDeliveries = [
      delivery('start_one', day, false),
      delivery('block_count', day, false),
      delivery('one_step', day, false),
    ];
    const reminder = createTaskReminder(input({
      recentDeliveries,
      tasks: [
        { text: 'Task one', status: 'todo' },
        { text: 'Task two', status: 'todo' },
        { text: 'Task three', status: 'todo' },
        { text: 'Task four', status: 'todo' },
      ],
    }));

    expect(reminder?.messageKey).toBe('up_next');
    expect(reminder?.body).toBe('Up next: Task one, Task two, Task three, and 1 more.');
  });
});
