import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowDownUp, BookOpen, ChevronDown, Ellipsis, Flame, HandHeart, Lightbulb, MessageCircle, Pencil, Pin, PinOff, Plus, Reply, Send, Target, ThumbsUp, Trash2, X } from 'lucide-react';
import { addPost, boardPins, boardPosts, boardReactions, deletePost, editPost, pinPost, react, unpinPost, unreact } from '@/lib/api';
import { KIND_LABEL, REACTIONS, arrange, cleanTopic, kindForHour, tally, usedTopics } from '@/lib/board';
import { addDays, clock, dayLabel, todayISO } from '@/lib/dates';
import { clearDraft, draftKey, readDraft, writeDraft } from '@/lib/drafts';
import { useLoad } from '@/lib/hooks';
import { useLiveTables } from '@/lib/live';
import { mentionHandle } from '@/lib/people';
import type { Pin as PinRow, Post, PostKind, Profile, Reaction, ReactionKind, Team } from '@/lib/types';
import { cn } from '@/lib/utils';
import { Avatar, HereDot } from './Avatar';
import { Segment } from './Segment';
import { stagger } from './Screen';
import { Button } from './ui/button';
import { Input, Label, Textarea } from './ui/field';
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from './ui/menu';
import { Sheet } from './ui/sheet';
import { toast } from './ui/toast';

type Line = Exclude<PostKind, 'reply'>;

interface LineDraft {
  kind: Line;
  body: string;
  tagged: string[];
  chosen: string[];
  topicDraft: string;
}

function readLineDraft(key: string, fallback: LineDraft): LineDraft {
  const saved = readDraft<Partial<LineDraft> | null>(key, null);
  const kind = saved?.kind === 'aim' || saved?.kind === 'learned' || saved?.kind === 'cheer' ? saved.kind : fallback.kind;
  return {
    kind,
    body: typeof saved?.body === 'string' ? saved.body.slice(0, 500) : fallback.body,
    tagged: Array.isArray(saved?.tagged) ? saved.tagged.filter((id): id is string => typeof id === 'string').slice(0, 10) : fallback.tagged,
    chosen: Array.isArray(saved?.chosen) ? saved.chosen.filter((topic): topic is string => typeof topic === 'string').slice(0, 5) : fallback.chosen,
    topicDraft: typeof saved?.topicDraft === 'string' ? saved.topicDraft.slice(0, 30) : fallback.topicDraft,
  };
}

const KIND_ICON: Record<Line, typeof Target> = { aim: Target, learned: BookOpen, cheer: HandHeart };
const REACTION_ICON: Record<ReactionKind, typeof ThumbsUp> = { clap: ThumbsUp, on_it: Flame, idea: Lightbulb };

interface Data {
  posts: Post[];
  pins: PinRow[];
  reactions: Reaction[];
}

/** The team's Board: pinned lines, then everyone's lines by day. Live for the whole team. */
export function Board({ me, team, people, here, openPostId }: { me: Profile; team: Team; people: Profile[]; here: Set<string>; openPostId?: string }) {
  const { data, error, reload, setData } = useLoad<Data>(async () => {
    const [posts, pins] = await Promise.all([boardPosts(team.id), boardPins(team.id)]);
    return { posts, pins, reactions: await boardReactions(posts.map((p) => p.id)) };
  }, [team.id]);
  useLiveTables(['posts', 'post_pins', 'post_reactions'], reload);

  const [topic, setTopic] = useState<string | null>(null);
  const [writing, setWriting] = useState<{ edit?: Post } | null>(null);
  const [threadId, setThreadId] = useState<string | null>(null);
  const [removing, setRemoving] = useState<Post | null>(null);
  const pendingReactions = useRef(new Set<string>());

  // The "+" beside the tab bar writes a new line.
  useEffect(() => {
    const on = () => setWriting({});
    window.addEventListener('routine:post', on);
    return () => window.removeEventListener('routine:post', on);
  }, []);

  useEffect(() => {
    if (openPostId && data?.posts.some((p) => p.id === openPostId)) setThreadId(openPostId);
  }, [openPostId, data]);

  const byId = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);
  const feed = data ? arrange(data.posts, data.pins, topic) : null;
  const topics = data ? usedTopics(data.posts) : [];
  const thread = threadId ? data?.posts.find((p) => p.id === threadId) ?? null : null;

  const patch = (fn: (d: Data) => Data) => data && setData(fn(data));

  async function toggleReaction(post: Post, kind: ReactionKind, mine: boolean) {
    const key = `${post.id}:${kind}`;
    if (!data || pendingReactions.current.has(key)) return;
    pendingReactions.current.add(key);
    const previous = data.reactions.filter((reaction) => reaction.post_id === post.id && reaction.user_id === me.id && reaction.kind === kind);
    const updateReaction = (reactions: Reaction[], add: boolean) => [
      ...reactions.filter((reaction) => !(reaction.post_id === post.id && reaction.user_id === me.id && reaction.kind === kind)),
      ...(add ? previous.length ? previous : [{ id: `new-${Date.now()}`, post_id: post.id, user_id: me.id, kind }] : []),
    ];
    setData((current) => current ? {
      ...current,
      reactions: updateReaction(current.reactions, !mine),
    } : current);
    try {
      await (mine ? unreact(post.id, me.id, kind) : react(post.id, me.id, kind));
    } catch (error) {
      setData((current) => current ? {
        ...current,
        reactions: updateReaction(current.reactions, mine),
      } : current);
      const reason = error instanceof Error ? error.message : 'Please try again.';
      toast(`Reaction did not save. ${reason}`, true);
    } finally {
      pendingReactions.current.delete(key);
    }
  }

  async function togglePin(post: Post, pinned: boolean) {
    try {
      await (pinned ? unpinPost(post.id) : pinPost(post.id, team.id));
      toast(pinned ? 'Unpinned' : 'Pinned to the top');
      reload();
    } catch {
      toast(pinned ? 'Only the person who pinned it or wrote it can unpin it.' : 'Not pinned. Check your connection.', true);
    }
  }

  async function remove(post: Post) {
    try {
      await deletePost(post.id);
      patch((d) => ({ ...d, posts: d.posts.filter((p) => p.id !== post.id && p.parent_id !== post.id) }));
      toast('Deleted');
    } catch {
      toast('Not deleted. Check your connection.', true);
    } finally {
      setRemoving(null);
    }
  }

  if (error)
    return (
      <div className="glass rounded-card p-4">
        <p className="text-body">{error}</p>
        <Button variant="plain" size="bare" className="mt-2" onClick={reload}>
          Try again
        </Button>
      </div>
    );
  if (!feed || !data) return <div className="glass h-40 animate-pulse rounded-card" role="status" aria-label="Loading" />;

  const row = (post: Post, pinned: boolean) => {
    const pin = data.pins.find((x) => x.post_id === post.id);
    return (
      <PostRow
        key={post.id}
        post={post}
        author={byId.get(post.user_id)}
        me={me}
        byId={byId}
        here={here.has(post.user_id) && post.user_id !== me.id}
        counts={tally(data.reactions, post.id, me.id)}
        replies={feed.replies.get(post.id)?.length ?? 0}
        pinned={pinned}
        canUnpin={!!pin && (pin.pinned_by === me.id || post.user_id === me.id)}
        onReact={(k, mine) => toggleReaction(post, k, mine)}
        onReply={() => setThreadId(post.id)}
        onPin={() => togglePin(post, pinned)}
        onEdit={() => setWriting({ edit: post })}
        onDelete={() => setRemoving(post)}
        onTopic={setTopic}
      />
    );
  };

  const empty = !feed.pinned.length && !feed.days.length;

  return (
    <motion.div variants={stagger.container} initial="initial" animate="animate" className="flex flex-col gap-4">
      {topic && (
        <motion.div variants={stagger.item} className="flex items-center gap-2">
          <span className="text-sub text-ink-2">Lines tagged</span>
          <button type="button" onClick={() => setTopic(null)} className="inline-flex h-10 items-center gap-1.5 rounded-full bg-tint-fill px-4 text-sub font-semibold text-tint-ink">
            #{topic} <X className="size-4" aria-label="Show all lines" />
          </button>
        </motion.div>
      )}

      {empty && (
        <motion.section variants={stagger.item} className="glass flex flex-col items-start gap-3 rounded-card p-5">
          <p className="text-head font-semibold">{topic ? `No lines tagged #${topic}` : 'No lines yet'}</p>
          <p className="text-sub text-ink-2">An aim for today, something you learned, or a cheer for a teammate.</p>
          <Button variant="tint" onClick={() => setWriting({})}>
            <Plus /> Write a line
          </Button>
        </motion.section>
      )}

      {feed.pinned.length > 0 && (
        <motion.section variants={stagger.item} className="space-y-1.5">
          <h2 className="label-case flex items-center gap-1.5 px-4 text-sub font-medium text-ink-2">
            <Pin className="size-3.5" /> Pinned
          </h2>
          <div className="glass divide-y divide-line overflow-hidden rounded-card">{feed.pinned.map((p) => row(p, true))}</div>
        </motion.section>
      )}

      {feed.days.map((d) => (
        <motion.section key={d.date} variants={stagger.item} className="space-y-1.5">
          <h2 className="label-case px-4 text-sub font-medium text-ink-2">{dayName(d.date)}</h2>
          <div className="glass divide-y divide-line overflow-hidden rounded-card">
            <AnimatePresence initial={false}>{d.posts.map((p) => row(p, false))}</AnimatePresence>
          </div>
        </motion.section>
      ))}

      <PostSheet
        open={!!writing}
        onOpenChange={(o) => !o && setWriting(null)}
        me={me}
        team={team}
        people={people}
        topics={topics}
        edit={writing?.edit}
        onSaved={(p) =>
          patch((d) => ({ ...d, posts: d.posts.some((x) => x.id === p.id) ? d.posts.map((x) => (x.id === p.id ? p : x)) : [p, ...d.posts] }))
        }
      />
      <ThreadSheet
        post={thread}
        replies={thread ? feed.replies.get(thread.id) ?? [] : []}
        reactions={data.reactions}
        me={me}
        byId={byId}
        onClose={() => setThreadId(null)}
        onReact={(post, mine) => toggleReaction(post, 'clap', mine)}
        onAdded={(p) => patch((d) => ({ ...d, posts: [p, ...d.posts] }))}
        onDeleted={(id) => patch((d) => ({ ...d, posts: d.posts.filter((x) => x.id !== id) }))}
      />
      <Sheet open={!!removing} onOpenChange={(o) => !o && setRemoving(null)} title="Delete this line?" description="Its replies go with it.">
        <div className="flex flex-col gap-2 pb-2">
          <Button variant="quiet" size="lg" className="text-danger" onClick={() => removing && remove(removing)}>
            <Trash2 /> Delete
          </Button>
          <Button variant="quiet" size="lg" onClick={() => setRemoving(null)}>
            Keep it
          </Button>
        </div>
      </Sheet>
    </motion.div>
  );
}

function dayName(date: string) {
  const today = todayISO();
  if (date === today) return 'Today';
  if (date === addDays(today, -1)) return 'Yesterday';
  return dayLabel(date);
}

function relativeCommentTime(value: string, now: number): string {
  const created = Date.parse(value);
  if (!Number.isFinite(created)) return '';
  const seconds = Math.max(0, Math.floor((now - created) / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d`;
  const weeks = Math.floor(days / 7);
  if (weeks < 5) return `${weeks}w`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months}mo`;
  return `${Math.floor(days / 365)}y`;
}

/** "Cheer for Kofi and Mia": who a cheer is for, from its tags. */
function names(ids: string[], byId: Map<string, Profile>, me: Profile) {
  const list = ids.map((id) => (id === me.id ? 'you' : byId.get(id)?.name.split(' ')[0] ?? 'someone'));
  return list.length <= 2 ? list.join(' and ') : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`;
}

function KindLine({ post, byId, me }: { post: Post; byId: Map<string, Profile>; me: Profile }) {
  if (post.kind === 'reply') return null;
  const Icon = KIND_ICON[post.kind];
  const forMe = post.people.includes(me.id);
  return (
    <span className="inline-flex min-w-0 items-center gap-1 text-sub text-ink-2">
      <Icon className="size-3.5 shrink-0" />
      <span className="truncate">{post.kind === 'cheer' ? `Cheer for ${names(post.people, byId, me)}` : KIND_LABEL[post.kind]}</span>
      {forMe && post.kind !== 'cheer' && <span className="shrink-0 font-semibold text-tint">, for you</span>}
    </span>
  );
}

function PostRow({
  post,
  author,
  me,
  byId,
  here,
  counts,
  replies,
  pinned,
  canUnpin,
  onReact,
  onReply,
  onPin,
  onEdit,
  onDelete,
  onTopic,
}: {
  post: Post;
  author?: Profile;
  me: Profile;
  byId: Map<string, Profile>;
  here: boolean;
  counts: ReturnType<typeof tally>;
  replies: number;
  pinned: boolean;
  canUnpin: boolean;
  onReact: (k: ReactionKind, mine: boolean) => void;
  onReply: () => void;
  onPin: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onTopic: (t: string) => void;
}) {
  const mine = post.user_id === me.id;
  const name = author ? (mine ? 'You' : author.name) : 'Someone who left';
  const tagged = post.kind === 'cheer' ? [] : post.people;
  return (
    <motion.article
      layout="position"
      initial={{ opacity: 0, y: -8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, height: 0 }}
      transition={{ type: 'spring', stiffness: 420, damping: 34 }}
      className="flex gap-3 px-4 pt-3 pb-1.5"
    >
      <a href={author ? `#/p/${author.id}/day/${post.date}` : undefined} className="shrink-0 self-start">
        <HereDot on={here}>
          <Avatar person={author ?? { name: '?', colour: me.colour }} size={38} />
        </HereDot>
      </a>
      <div className="min-w-0 flex-1">
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <p className="flex items-baseline gap-2">
              <span className="title-case truncate text-body font-semibold">{name}</span>
              <span className="tabular shrink-0 text-sub text-ink-2">
                {clock(post.created_at)}
                {post.edited_at ? ', edited' : ''}
              </span>
            </p>
            <KindLine post={post} byId={byId} me={me} />
          </div>
          <Menu>
            <MenuTrigger asChild>
              <button type="button" aria-label="More" className="-mt-1.5 -mr-2 grid size-10 shrink-0 place-items-center rounded-full text-ink-2 hover:bg-fill">
                <Ellipsis className="size-5" />
              </button>
            </MenuTrigger>
            <MenuContent>
              <MenuItem icon={<Reply />} onSelect={onReply}>
                Reply
              </MenuItem>
              {(!pinned || canUnpin) && (
                <MenuItem icon={pinned ? <PinOff /> : <Pin />} onSelect={onPin}>
                  {pinned ? 'Unpin' : 'Pin to the top'}
                </MenuItem>
              )}
              {mine && (
                <>
                  <MenuSeparator />
                  <MenuItem icon={<Pencil />} onSelect={onEdit}>
                    Edit
                  </MenuItem>
                  <MenuItem icon={<Trash2 />} danger onSelect={onDelete}>
                    Delete
                  </MenuItem>
                </>
              )}
            </MenuContent>
          </Menu>
        </div>

        <p className="mt-1 whitespace-pre-wrap break-words text-body">{post.body}</p>

        {(tagged.length > 0 || post.topics.length > 0) && (
          <p className="mt-1.5 flex flex-wrap gap-x-2 gap-y-1 text-sub">
            {tagged.map((id) => (
              <a key={id} href={`#/p/${id}/day`} className={cn('font-medium', id === me.id ? 'text-tint' : 'text-ink-2')}>
                @{byId.get(id)?.name.split(' ')[0] ?? 'someone'}
              </a>
            ))}
            {post.topics.map((t) => (
              <button key={t} type="button" onClick={() => onTopic(t)} className="font-medium text-tint">
                #{t}
              </button>
            ))}
          </p>
        )}

        <div className="mt-1 -ml-2.5 flex items-center">
          {REACTIONS.map(({ kind, label }) => {
            const Icon = REACTION_ICON[kind];
            const c = counts[kind];
            return (
              <button
                key={kind}
                type="button"
                aria-label={c.count ? `${label}, ${c.count}` : label}
                aria-pressed={c.mine}
                onClick={() => onReact(kind, c.mine)}
                className={cn(
                  'inline-flex h-10 min-w-10 items-center justify-center gap-1 rounded-full px-2.5 text-sub font-semibold transition-colors active:scale-95',
                  c.mine ? 'bg-tint/12 text-tint' : 'text-ink-2 hover:bg-fill',
                )}
              >
                <motion.span key={`${kind}-${c.mine}`} initial={c.mine ? { scale: 0.6 } : false} animate={{ scale: 1 }} transition={{ type: 'spring', stiffness: 600, damping: 18 }}>
                  <Icon className="size-[1.0625rem]" strokeWidth={c.mine ? 2.4 : 2} />
                </motion.span>
                {c.count > 0 && <span className="tabular">{c.count}</span>}
              </button>
            );
          })}
          <button
            type="button"
            onClick={onReply}
            aria-label={replies ? `${replies} ${replies === 1 ? 'reply' : 'replies'}` : 'Reply'}
            className="inline-flex h-10 min-w-10 items-center justify-center gap-1 rounded-full px-2.5 text-sub font-semibold text-ink-2 hover:bg-fill"
          >
            <MessageCircle className="size-[1.0625rem]" />
            {replies > 0 && <span className="tabular">{replies}</span>}
          </button>
        </div>
      </div>
    </motion.article>
  );
}

/** Write or edit a line: what kind, the words, who it tags and its topics. */
export function PostSheet({
  open,
  onOpenChange,
  me,
  team,
  people,
  topics,
  edit,
  kind: startKind,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  me: Profile;
  team: Team;
  people: Profile[];
  topics: string[];
  edit?: Post;
  kind?: Line;
  onSaved: (p: Post) => void;
}) {
  const isEditing = !!edit;
  const storageKey = isEditing
    ? draftKey('line-edit', me.id, edit.id)
    : draftKey('line-new', me.id, team.id, todayISO());
  const initial = useMemo<LineDraft>(() => ({
    kind: edit && edit.kind !== 'reply' ? edit.kind : startKind ?? kindForHour(new Date().getHours()),
    body: edit?.body ?? '',
    tagged: edit?.people ?? [],
    chosen: edit?.topics ?? [],
    topicDraft: '',
  }), [edit, startKind]);
  const [form, setForm] = useState(() => readLineDraft(storageKey, initial));
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setForm(readLineDraft(storageKey, initial));
  }, [open, storageKey, initial]);

  function patchForm(patch: Partial<LineDraft>) {
    const next = { ...form, ...patch };
    setForm(next);
    writeDraft(storageKey, next);
  }

  const others = people.filter((p) => p.id !== me.id);
  const cheer = form.kind === 'cheer';
  const ready = form.body.trim().length > 0 && (!cheer || form.tagged.length > 0) && !busy;
  const hint = { aim: 'What you are going for today', learned: 'One thing you learned', cheer: 'Thanks, or a push for them' }[form.kind];

  function addTopic(raw: string) {
    const t = cleanTopic(raw);
    const chosen = t && !form.chosen.includes(t) && form.chosen.length < 5 ? [...form.chosen, t] : form.chosen;
    patchForm({ chosen, topicDraft: '' });
  }

  async function save() {
    if (!ready) return;
    setBusy(true);
    const final = form.topicDraft.trim() ? [...new Set([...form.chosen, cleanTopic(form.topicDraft)].filter(Boolean))].slice(0, 5) : form.chosen;
    try {
      const saved = edit
        ? await editPost(edit.id, { body: form.body.trim(), people: form.tagged, topics: final })
        : await addPost({ team_id: team.id, date: todayISO(), kind: form.kind, body: form.body.trim(), people: form.tagged, topics: final });
      clearDraft(storageKey);
      onSaved(saved);
      toast(edit ? 'Saved' : 'Posted to the Board');
      onOpenChange(false);
    } catch {
      toast('Not posted. Check your connection.', true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title={edit ? 'Edit line' : 'New line'}
      left={
        <Button variant="plain" size="bare" onClick={() => onOpenChange(false)}>
          Cancel
        </Button>
      }
      right={
        <Button variant="plain" size="bare" className="font-semibold" disabled={!ready} onClick={save}>
          {edit ? 'Save' : 'Post'}
        </Button>
      }
    >
      <div className="space-y-4 pb-3">
        {!edit && (
          <Segment
            label="Kind of line"
            value={form.kind}
            onChange={(kind) => patchForm({ kind })}
            options={[
              { value: 'aim', label: 'Aim' },
              { value: 'learned', label: 'Learned' },
              { value: 'cheer', label: 'Cheer' },
            ]}
          />
        )}
        <div>
          <Textarea autoFocus value={form.body} maxLength={500} rows={4} onChange={(e) => patchForm({ body: e.target.value })} placeholder={hint} aria-label="Line" />
          {form.body.length > 440 && <p className="tabular mt-1 px-1 text-right text-cap text-ink-2">{500 - form.body.length} left</p>}
          {(form.body || form.tagged.length || form.chosen.length || form.topicDraft) && <p className="mt-1 px-1 text-cap text-ink-2" role="status">Draft saved on this device</p>}
        </div>

        {others.length > 0 && (
          <div>
            <Label>{cheer ? 'For' : 'Tag people'}</Label>
            <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none]">
              {others.map((p) => {
                const on = form.tagged.includes(p.id);
                return (
                  <button
                    key={p.id}
                    type="button"
                    aria-pressed={on}
                    onClick={() => patchForm({ tagged: on ? form.tagged.filter((x) => x !== p.id) : [...form.tagged, p.id].slice(0, 10) })}
                    className={cn(
                      'inline-flex h-10 shrink-0 items-center gap-2 rounded-full pr-4 pl-1.5 text-sub font-semibold transition-colors',
                      on ? 'bg-tint-fill text-tint-ink' : 'bg-fill text-ink',
                    )}
                  >
                    <Avatar person={p} size={28} />
                    <span className="title-case">{p.name.split(' ')[0] || 'No name'}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div>
          <Label htmlFor="topic">Topics</Label>
          <div className="flex flex-wrap gap-2">
            {form.chosen.map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => patchForm({ chosen: form.chosen.filter((x) => x !== t) })}
                className="inline-flex h-10 items-center gap-1 rounded-full bg-tint-fill pr-3 pl-4 text-sub font-semibold text-tint-ink"
                aria-label={`Remove #${t}`}
              >
                #{t} <X className="size-4" />
              </button>
            ))}
            {form.chosen.length < 5 && (
              <Input
                id="topic"
                value={form.topicDraft}
                maxLength={30}
                onChange={(e) => patchForm({ topicDraft: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ',') {
                    e.preventDefault();
                    addTopic(form.topicDraft);
                  }
                }}
                onBlur={() => form.topicDraft.trim() && addTopic(form.topicDraft)}
                placeholder="Add a topic"
                enterKeyHint="done"
                className="h-10 w-40 flex-1 rounded-full"
              />
            )}
          </div>
          {form.chosen.length < 5 && topics.some((t) => !form.chosen.includes(t)) && (
            <div className="-mx-4 mt-2 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none]">
              {topics
                .filter((t) => !form.chosen.includes(t))
                .slice(0, 8)
                .map((t) => (
                  <button key={t} type="button" onClick={() => addTopic(t)} className="h-10 shrink-0 rounded-full bg-fill px-4 text-sub font-medium text-ink-2 hover:text-ink">
                    #{t}
                  </button>
                ))}
            </div>
          )}
        </div>
      </div>
    </Sheet>
  );
}

/** A line and its replies; write a reply at the bottom. */
function ThreadSheet({
  post,
  replies,
  reactions,
  me,
  byId,
  onClose,
  onReact,
  onAdded,
  onDeleted,
}: {
  post: Post | null;
  replies: Post[];
  reactions: Reaction[];
  me: Profile;
  byId: Map<string, Profile>;
  onClose: () => void;
  onReact: (post: Post, mine: boolean) => void;
  onAdded: (p: Post) => void;
  onDeleted: (id: string) => void;
}) {
  const [draft, setDraftState] = useState<{ text: string; replyToId: string | null }>({ text: '', replyToId: null });
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [newestFirst, setNewestFirst] = useState(true);
  const formId = useId();
  const end = useRef<HTMLDivElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const last = useRef<Post | null>(null);
  const storageKey = draftKey('line-reply', me.id, post?.id ?? 'closed');
  if (post) last.current = post;
  const shown = post ?? last.current;
  const comments = post ? [post, ...replies] : [];
  const commentsById = new Map(comments.map((comment) => [comment.id, comment]));
  const replyTarget = draft.replyToId ? commentsById.get(draft.replyToId) ?? null : null;
  const targetPerson = replyTarget ? byId.get(replyTarget.user_id) : undefined;
  const repliesByTarget = new Map<string, Post[]>();
  for (const reply of replies) {
    const targetId = reply.reply_to_id && commentsById.has(reply.reply_to_id) ? reply.reply_to_id : post?.id;
    if (!targetId) continue;
    const list = repliesByTarget.get(targetId) ?? [];
    list.push(reply);
    repliesByTarget.set(targetId, list);
  }

  function orderedReplies(targetId: string) {
    return [...(repliesByTarget.get(targetId) ?? [])].sort((a, b) => newestFirst
      ? b.created_at.localeCompare(a.created_at)
      : a.created_at.localeCompare(b.created_at));
  }

  function withoutReplyMention(text: string, targetId: string | null): string {
    const target = targetId ? commentsById.get(targetId) : null;
    const person = target ? byId.get(target.user_id) : undefined;
    if (!person) return text;
    const prefix = `@${mentionHandle(person)}`;
    if (text === prefix) return '';
    return text.startsWith(`${prefix} `) ? text.slice(prefix.length).trimStart() : text;
  }

  useEffect(() => {
    if (!post) return;
    const saved = readDraft<{ text?: string; replyToId?: string | null } | string | null>(storageKey, null);
    const replyToId = typeof saved === 'object' && typeof saved?.replyToId === 'string' ? saved.replyToId : null;
    const savedText = typeof saved === 'string' ? saved : typeof saved?.text === 'string' ? saved.text : '';
    setDraftState(typeof saved === 'string'
      ? { text: saved, replyToId: null }
      : { text: withoutReplyMention(savedText, replyToId), replyToId });
  }, [post?.id, storageKey]);

  useEffect(() => {
    if (!post) return;
    setNow(Date.now());
    const interval = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(interval);
  }, [post?.id]);

  function changeDraft(next: { text: string; replyToId: string | null }) {
    setDraftState(next);
    if (post) writeDraft(storageKey, next);
  }

  function startReply(target: Post) {
    changeDraft({ text: withoutReplyMention(draft.text, draft.replyToId), replyToId: target.id });
    window.requestAnimationFrame(() => composer.current?.focus());
  }

  useEffect(() => {
    if (!composer.current) return;
    composer.current.style.height = '0px';
    composer.current.style.height = `${Math.min(composer.current.scrollHeight, 112)}px`;
  }, [draft.text]);

  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end', behavior: 'smooth' });
  }, [replies.length]);

  async function send() {
    const body = draft.text.trim();
    if (!post || !body || busy) return;
    const target = replyTarget ?? post;
    setBusy(true);
    try {
      onAdded(await addPost({
        team_id: post.team_id,
        date: todayISO(),
        kind: 'reply',
        body,
        parent_id: post.id,
        reply_to_id: target.id,
        people: [target.user_id],
      }));
      clearDraft(storageKey);
      setDraftState({ text: '', replyToId: null });
    } catch {
      toast('Not sent. Check your connection.', true);
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string) {
    try {
      await deletePost(id);
      onDeleted(id);
    } catch {
      toast('Not deleted. Check your connection.', true);
    }
  }

  const author = shown ? byId.get(shown.user_id) : undefined;
  const replyReady = !!draft.text.trim();
  const rootReplies = shown ? orderedReplies(shown.id) : [];
  function likeButton(comment: Post) {
    const like = tally(reactions, comment.id, me.id).clap;
    return (
      <button
        type="button"
        aria-label={`${like.mine ? 'Unlike' : 'Like'} ${comment.kind === 'reply' ? 'reply' : 'comment'}, ${like.count} likes`}
        aria-pressed={like.mine}
        onClick={() => onReact(comment, like.mine)}
        className={cn('inline-flex h-9 items-center gap-1.5 text-sub font-medium transition-colors', like.mine ? 'text-tint' : 'text-ink-2 hover:text-tint')}
      >
        <ThumbsUp className={cn('size-4', like.mine && 'fill-current')} />
        <span className="tabular">{like.count}</span>
      </button>
    );
  }

  function renderReply(reply: Post): React.ReactNode {
    const person = byId.get(reply.user_id);
    const children = orderedReplies(reply.id);
    return (
      <li key={reply.id} className={cn(
        'relative min-w-0 before:absolute before:-left-[18px] before:top-0 before:h-[18px] before:w-[18px] before:rounded-bl-[18px] before:border-b-2 before:border-l-2 before:border-tint',
        children.length > 0 && 'after:pointer-events-none after:absolute after:left-[17px] after:top-[17px] after:bottom-0 after:border-l-2 after:border-tint',
      )}>
        <article className="flex min-w-0 gap-3">
          <Avatar person={person ?? { name: '?', colour: me.colour }} size={34} className="z-10" />
          <div className="relative z-10 min-w-0 flex-1">
            <p className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <span className="title-case text-body font-semibold">{person?.name ?? 'Someone'}</span>
              <time className="tabular text-sub text-ink-2">{relativeCommentTime(reply.created_at, now)}</time>
            </p>
            <p className="mt-1 whitespace-pre-wrap break-words text-body">{reply.body}</p>
            <div className="mt-1 flex h-9 items-center gap-4">
              {likeButton(reply)}
              <button type="button" onClick={() => startReply(reply)} className="inline-flex h-9 items-center gap-1.5 text-sub font-medium text-ink-2 hover:text-tint">
                <MessageCircle className="size-4" /> Reply
              </button>
              {reply.user_id === me.id && (
                <button type="button" aria-label="Delete reply" onClick={() => remove(reply.id)} className="grid size-9 place-items-center rounded-full text-ink-2 hover:bg-fill">
                  <Trash2 className="size-4" />
                </button>
              )}
            </div>
          </div>
        </article>
        {children.length > 0 && (
          <ul className="relative ml-[17px] mt-2 space-y-4 pl-[18px]">
            {children.map(renderReply)}
          </ul>
        )}
      </li>
    );
  }

  return (
    <Sheet
      open={!!post}
      onOpenChange={(o) => !o && onClose()}
      title="Comments"
      className="w-full md:w-[min(92vw,760px)]"
      left={(
        <Button variant="plain" size="bare" onClick={onClose}>
          Close
        </Button>
      )}
    >
      {shown && (
        <div className="pb-3">
          <form
            id={formId}
            className="relative mb-5 rounded-[20px] bg-fill p-3"
            onSubmit={(e) => {
              e.preventDefault();
              send();
            }}
          >
            <Textarea
              ref={composer}
              value={draft.text}
              rows={2}
              maxLength={500}
              onChange={(e) => changeDraft({ ...draft, text: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  e.currentTarget.form?.requestSubmit();
                }
              }}
              placeholder={targetPerson ? `Reply to @${mentionHandle(targetPerson)}` : 'Add a comment...'}
              aria-label="Add a comment"
              enterKeyHint="send"
              className="min-h-24 max-h-40 border-0 bg-transparent px-2 pt-1 pb-12 focus:ring-0"
            />
            <div className="absolute right-3 bottom-3 left-5 flex items-center justify-between gap-3">
              <span className="min-w-0 truncate text-sub text-ink-2">
                {targetPerson ? `Replying to @${mentionHandle(targetPerson)}` : ''}
              </span>
              <Button type="submit" variant="tint" size="md" disabled={!replyReady || busy}>
                <Send /> Send
              </Button>
            </div>
          </form>

          <div className="border-t border-line pt-4">
            <div className="mb-5 flex items-center justify-between gap-3">
              <h2 className="text-head font-semibold text-ink">Comments <span className="ml-1.5 rounded-full bg-tint-fill px-2 py-0.5 text-sub text-tint-ink">{replies.length + 1}</span></h2>
              <button type="button" onClick={() => setNewestFirst((value) => !value)} className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-2 text-sub font-medium text-ink-2 hover:bg-fill hover:text-ink" aria-label="Change comment order">
                <ArrowDownUp className="size-4" /> {newestFirst ? 'Most recent' : 'Oldest first'} <ChevronDown className="size-4" />
              </button>
            </div>

            <ul className="space-y-5">
              <li className={cn('relative min-w-0', rootReplies.length > 0 && 'before:pointer-events-none before:absolute before:left-[18px] before:top-[19px] before:bottom-0 before:border-l-2 before:border-tint')}>
                <article className="relative z-10 flex min-w-0 gap-3">
                  <Avatar person={author ?? { name: '?', colour: me.colour }} size={38} className="z-10" />
                  <div className="relative z-10 min-w-0 flex-1">
                    <p className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                      <span className="title-case text-body font-semibold">{author?.name ?? 'Someone'}</span>
                      <time className="tabular text-sub text-ink-2">{relativeCommentTime(shown.created_at, now)}</time>
                    </p>
                    <KindLine post={shown} byId={byId} me={me} />
                    <p className="mt-1 whitespace-pre-wrap break-words text-body">{shown.body}</p>
                    <div className="mt-1 flex h-9 items-center gap-4">
                      {likeButton(shown)}
                      <button type="button" onClick={() => startReply(shown)} className="inline-flex h-9 items-center gap-1.5 text-sub font-medium text-ink-2 hover:text-tint">
                      <MessageCircle className="size-4" /> Reply
                      </button>
                    </div>
                  </div>
                </article>
                {rootReplies.length > 0 && (
                  <ul className="relative ml-[18px] space-y-4 pl-[18px]">
                    {rootReplies.map(renderReply)}
                  </ul>
                )}
              </li>
            </ul>
            {replies.length === 0 && <p className="mt-2 pl-[50px] text-sub text-ink-2">No replies yet.</p>}
            <div ref={end} />
          </div>
        </div>
      )}
    </Sheet>
  );
}
