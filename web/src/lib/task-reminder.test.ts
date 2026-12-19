import { describe, expect, it } from 'vitest';
import { createTaskReminder } from '../../../supabase/functions/_shared/task-reminder-copy';

const input = (overrides: Partial<Parameters<typeof createTaskReminder>[0]> = {}) => ({
  userId: 'user-1',
  localDate: '2026-12-20',
  blockId: 'block-1',
  blockName: 'Morning planning',
  tasks: [{ text: 'Review the day plan', status: 'todo' as const }],
  recentMessageKeys: [],
  ...overrides,
});

describe('task reminder copy', () => {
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

  it('chooses a message that has not appeared recently when one is available', () => {
    const reminder = createTaskReminder(input({
      recentMessageKeys: ['up_next', 'start_one', 'block_count'],
    }));

    expect(reminder?.messageKey).toBe('one_step');
  });

  it('falls back to the least recently used message when all styles appeared recently', () => {
    const reminder = createTaskReminder(input({
      recentMessageKeys: ['up_next', 'start_one', 'one_step', 'block_count'],
    }));

    expect(reminder?.messageKey).toBe('block_count');
  });

  it('shows only three task names before reporting the remainder', () => {
    const reminder = createTaskReminder(input({
      recentMessageKeys: ['start_one', 'block_count', 'one_step'],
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
