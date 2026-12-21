import { useEffect, useId, useRef, useState } from 'react';
import { addTask, deleteTask, saveReview, updateTask } from '@/lib/api';
import { clearDraft, draftKey, readDraft, writeDraft } from '@/lib/drafts';
import { useAutosave } from '@/lib/hooks';
import { blockNow } from '@/lib/now';
import type { FullDay, Status, Task, TaskEffortSize } from '@/lib/types';
import { cn } from '@/lib/utils';
import { Button } from './ui/button';
import { Input, Label, Textarea } from './ui/field';
import { Sheet } from './ui/sheet';
import { toast } from './ui/toast';
import { Segment } from './Segment';
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from './ui/menu';

/** Quick add: type, pick the block (the one on now is chosen for you), Enter. Stays open for the next one. */
export function AddSheet({
  open,
  onOpenChange,
  full,
  blockId,
  onAdded,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  full: FullDay;
  blockId?: string;
  onAdded: (t: Task) => void;
}) {
  const fallback = (() => {
    const { current, next } = blockNow(full.blocks);
    return full.blocks[current]?.id ?? full.blocks[next]?.id ?? full.blocks[0]?.id ?? '';
  })();
  const storageKey = draftKey('task-add', full.day.user_id, full.day.date);
  const [draft, setDraftState] = useState(() => {
    const saved = readDraft<{ text?: string; target?: string } | null>(storageKey, null);
    const target = saved?.target && full.blocks.some((block) => block.id === saved.target) ? saved.target : blockId ?? fallback;
    return { text: typeof saved?.text === 'string' ? saved.text.slice(0, 200) : '', target };
  });
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const formId = useId();

  function setDraft(next: typeof draft) {
    setDraftState(next);
    writeDraft(storageKey, next);
  }

  useEffect(() => {
    if (!open || !blockId || draft.text || draft.target === blockId) return;
    setDraft({ ...draft, target: blockId });
  }, [open, blockId, draft]);

  async function add() {
    const clean = draft.text.trim().slice(0, 200);
    if (!clean || !draft.target || busy) return;
    setBusy(true);
    try {
      const position = full.tasks.filter((t) => t.day_block_id === draft.target).length + 1;
      onAdded(await addTask(full.day.id, draft.target, clean, position));
      clearDraft(storageKey);
      setDraftState({ ...draft, text: '' });
      input.current?.focus();
    } catch {
      toast('Not added. Check your connection.', true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title="New task"
      right={
        <Button type="submit" form={formId} variant="plain" size="bare" className="font-semibold" disabled={!draft.text.trim() || busy}>
          Add task
        </Button>
      }
    >
      <form
        id={formId}
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          add();
        }}
      >
        <Input
          ref={input}
          autoFocus
          value={draft.text}
          maxLength={200}
          onChange={(e) => setDraft({ ...draft, text: e.target.value })}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
              e.preventDefault();
              e.currentTarget.form?.requestSubmit();
            }
          }}
          placeholder="What needs doing?"
          aria-label="Task"
          enterKeyHint="done"
        />
        {draft.text && <p className="-mt-2 px-1 text-cap text-ink-2" role="status">Draft saved on this device</p>}
        <div>
          <Label>Block</Label>
          <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none]">
            {full.blocks.map((b) => (
              <button
                key={b.id}
                type="button"
                onClick={() => setDraft({ ...draft, target: b.id })}
                className={cn(
                  'title-case h-9 shrink-0 rounded-full px-4 text-sub font-semibold transition-colors',
                  draft.target === b.id ? 'bg-tint-fill text-tint-ink' : 'bg-fill text-ink-2 hover:text-ink',
                )}
              >
                {b.name}
              </button>
            ))}
          </div>
        </div>
        <Button variant="tint" size="lg" type="submit" disabled={!draft.text.trim() || busy}>
          Add task
        </Button>
      </form>
    </Sheet>
  );
}

/** Edit one task: words, status, note; delete asks once more. */
export function TaskSheet({ task, onClose, onSaved, onDeleted }: { task: Task | null; onClose: () => void; onSaved: (t: Task) => void; onDeleted: (id: string) => void }) {
  type EditDraft = { text: string; status: Status; note: string; effortSize: TaskEffortSize | null };
  const storageKey = task ? draftKey('task-edit', task.day_id, task.id) : '';
  const [form, setFormState] = useState<EditDraft>({ text: '', status: 'todo', note: '', effortSize: null });
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (task) {
      const saved = readDraft<Partial<EditDraft> | null>(storageKey, null);
      const effortSize = saved?.effortSize === 'small' || saved?.effortSize === 'medium' || saved?.effortSize === 'large' ? saved.effortSize : task.effort_size ?? null;
      setFormState({
        text: typeof saved?.text === 'string' ? saved.text.slice(0, 200) : task.text,
        status: saved?.status === 'todo' || saved?.status === 'half' || saved?.status === 'done' ? saved.status : task.status,
        note: typeof saved?.note === 'string' ? saved.note.slice(0, 500) : task.note,
        effortSize,
      });
      setSure(false);
    }
  }, [task?.id, storageKey]);

  function patchForm(patch: Partial<EditDraft>) {
    const next = { ...form, ...patch };
    setFormState(next);
    if (task) writeDraft(storageKey, next);
  }

  const changed = !!task && (form.text.trim() !== task.text || form.status !== task.status || form.note.trim() !== task.note || form.effortSize !== (task.effort_size ?? null));

  async function save() {
    if (!task) return;
    if (!changed) {
      clearDraft(storageKey);
      return onClose();
    }
    if (!form.text.trim()) return;
    setBusy(true);
    try {
      const update = { text: form.text.trim(), status: form.status, note: form.note.trim(), effort_size: form.effortSize };
      await updateTask(task.id, update);
      clearDraft(storageKey);
      onSaved({ ...task, ...update });
      onClose();
    } catch {
      toast('Not saved. Check your connection.', true);
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!task) return;
    if (!sure) return setSure(true);
    setBusy(true);
    try {
      await deleteTask(task.id);
      clearDraft(storageKey);
      onDeleted(task.id);
      onClose();
    } catch {
      toast('Not deleted. Check your connection.', true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet
      open={!!task}
      onOpenChange={(o) => !o && onClose()}
      title="Task"
      left={
        <Button variant="plain" size="bare" onClick={onClose}>
          Cancel
        </Button>
      }
      right={
        <Button variant="plain" size="bare" className="font-semibold" disabled={busy || !form.text.trim()} onClick={save}>
          Done
        </Button>
      }
    >
      <div className="space-y-4 pb-2">
        <Input value={form.text} maxLength={200} onChange={(e) => patchForm({ text: e.target.value })} aria-label="Task" />
        {changed && <p className="-mt-3 px-1 text-cap text-ink-2" role="status">Draft saved on this device</p>}
        <div className="flex min-h-10 items-center justify-between gap-3">
          <div>
            <Label>Effort size</Label>
            <p className="text-sub text-ink-2">How much work it takes</p>
          </div>
          <Menu>
            <MenuTrigger asChild>
              <Button type="button" variant="plain" size="md" className="title-case" aria-label={`Effort size: ${form.effortSize ?? 'not set'}`}>
                {form.effortSize ?? 'Set size'}
              </Button>
            </MenuTrigger>
            <MenuContent>
              {(['small', 'medium', 'large'] as const).map((size) => (
                <MenuItem key={size} className="title-case" onSelect={() => patchForm({ effortSize: size })}>
                  {size}
                </MenuItem>
              ))}
              {form.effortSize && (
                <>
                  <MenuSeparator />
                  <MenuItem onSelect={() => patchForm({ effortSize: null })}>Clear size</MenuItem>
                </>
              )}
            </MenuContent>
          </Menu>
        </div>
        <Segment
          label="Status"
          value={form.status}
          onChange={(status) => patchForm({ status })}
          options={[
            { value: 'todo', label: 'Not started' },
            { value: 'half', label: 'Half done' },
            { value: 'done', label: 'Done' },
          ]}
        />
        <Textarea value={form.note} maxLength={500} onChange={(e) => patchForm({ note: e.target.value })} placeholder="Note" aria-label="Note" />
        <Button variant="danger" size="lg" className="bg-fill" disabled={busy} onClick={remove}>
          {sure ? 'Tap again to delete' : 'Delete task'}
        </Button>
      </div>
    </Sheet>
  );
}

/** The evening review: three questions, saved as you type. */
export function ReviewSheet({ open, onOpenChange, full, onChange }: { open: boolean; onOpenChange: (o: boolean) => void; full: FullDay; onChange: (f: FullDay) => void }) {
  const fields: { key: 'missed' | 'fix' | 'tomorrow'; label: string; hint: string }[] = [
    { key: 'missed', label: "What didn't happen", hint: 'And why' },
    { key: 'fix', label: 'The fix', hint: 'What changes tomorrow' },
    { key: 'tomorrow', label: "Tomorrow's top three", hint: 'One per line' },
  ];
  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title="Evening review"
      right={
        <Button variant="plain" size="bare" className="font-semibold" onClick={() => onOpenChange(false)}>
          Done
        </Button>
      }
    >
      <div className="space-y-4 pb-2">
        {fields.map((f) => (
          <AutoField
            key={f.key + full.day.id}
            label={f.label}
            placeholder={f.hint}
            value={full.day[f.key]}
            onLocal={(v) => onChange({ ...full, day: { ...full.day, [f.key]: v } })}
            onSave={(v) => saveReview(full.day.id, { [f.key]: v })}
          />
        ))}
      </div>
    </Sheet>
  );
}

/** A text box that saves itself after a pause and says so. */
export function AutoField({
  label,
  value,
  placeholder,
  onLocal,
  onSave,
  rows = 3,
}: {
  label: string;
  value: string;
  placeholder?: string;
  onLocal: (v: string) => void;
  onSave: (v: string) => Promise<void>;
  rows?: number;
}) {
  const { state, push } = useAutosave(onSave);
  const id = useRef(`f${Math.random().toString(36).slice(2)}`).current;
  return (
    <div>
      <div className="flex items-baseline justify-between">
        <Label htmlFor={id}>{label}</Label>
        <span className={cn('px-1 text-cap', state === 'error' ? 'text-danger' : 'text-ink-2')} role="status">
          {state === 'saving' ? 'Saving' : state === 'saved' ? 'Saved' : state === 'error' ? 'Not saved' : ''}
        </span>
      </div>
      <Textarea
        id={id}
        rows={rows}
        value={value}
        maxLength={2000}
        placeholder={placeholder}
        onChange={(e) => {
          onLocal(e.target.value);
          push(e.target.value);
        }}
      />
    </div>
  );
}
