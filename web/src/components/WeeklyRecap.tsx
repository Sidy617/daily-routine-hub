import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { AnimatePresence, animate, motion, useMotionValue, useReducedMotion, useTransform } from 'motion/react';
import { ArrowLeft, ArrowRight, Award, Check, ChevronRight, Download, Pause, Play, Share2, Sparkles, X } from 'lucide-react';
import { Dialog } from 'radix-ui';
import { blockTotals, dayTotals } from '@/lib/api';
import { addDays, dayLabel, fromISO, rangeLabel, todayISO, weekStart } from '@/lib/dates';
import { activeDays, pct, score, sumTotals } from '@/lib/stats';
import { useLoad } from '@/lib/hooks';
import type { BlockTotal, DayTotal, Profile, Team } from '@/lib/types';
import { Ring } from '@/components/Ring';
import { Button } from '@/components/ui/button';
import { toast } from '@/components/ui/toast';
import { canSee } from '@/lib/people';

const SLIDE_MS = 4_000;

type RecapData = { days: DayTotal[]; blocks: BlockTotal[]; teamDays: DayTotal[] };
type DayStoryRow = { date: string; totals: DayTotal | undefined };
type TeamDistinction = { title: string; detail: string };
type RecapImageData = {
  from: string;
  to: string;
  rate: number;
  active: number;
  done: number;
  total: number;
  topBlock: string | null;
  bestDay: string | null;
  days: DayStoryRow[];
};

function mostCompletedBlock(blocks: BlockTotal[]) {
  const totals = new Map<string, number>();
  for (const block of blocks) totals.set(block.name, (totals.get(block.name) ?? 0) + block.done);
  const ranked = [...totals].filter(([, done]) => done > 0).sort((a, b) => b[1] - a[1]);
  return ranked[0] && ranked[0][1] !== ranked[1]?.[1] ? ranked[0] : null;
}

function busiestDay(days: DayTotal[]) {
  const ranked = [...days].filter((day) => day.done > 0).sort((a, b) => b.done - a.done || a.date.localeCompare(b.date));
  return ranked[0] && ranked[0].done !== ranked[1]?.done ? ranked[0] : null;
}

function teamDistinction(rows: DayTotal[], meId: string): TeamDistinction | null {
  const people = [...new Set(rows.map((row) => row.user_id))].map((id) => {
    const days = rows.filter((row) => row.user_id === id);
    const totals = sumTotals(days);
    return { id, days: activeDays(days), ...totals, rate: totals.total ? score(totals) : null };
  }).filter((person) => person.total > 0);
  if (people.length < 2) return null;

  const mine = people.find((person) => person.id === meId);
  if (!mine) return null;
  const candidates: TeamDistinction[] = [];
  const uniqueLeader = (value: (person: typeof people[number]) => number, eligible: (person: typeof people[number]) => boolean) => {
    const ranked = people.filter(eligible).sort((a, b) => value(b) - value(a));
    return ranked.length > 1 && ranked[0]?.id === meId && value(ranked[0]) > value(ranked[1]);
  };

  if (mine.days >= 3 && mine.total >= 5 && uniqueLeader((person) => person.days, (person) => person.total >= 5)) {
    candidates.push({ title: 'Most consistent week', detail: `Your days had tracked tasks on ${mine.days} of 7 days.` });
  }
  if (mine.total >= 5 && uniqueLeader((person) => person.done, (person) => person.total >= 5)) {
    candidates.push({ title: 'Most tasks completed', detail: `${mine.done} tasks marked done across your shared team.` });
  }
  if (mine.total >= 5 && uniqueLeader((person) => person.rate ?? 0, (person) => person.total >= 5)) {
    candidates.push({ title: 'Highest completion rate', detail: `${pct(mine.rate ?? 0)}% of your recorded tasks were completed.` });
  }
  return candidates[0] ?? null;
}

function CountUp({ value }: { value: number }) {
  const reduced = useReducedMotion();
  const count = useMotionValue(reduced ? value : 0);
  const rounded = useTransform(count, (latest) => Math.round(latest).toLocaleString());
  useEffect(() => {
    if (reduced) {
      count.set(value);
      return;
    }
    const controls = animate(count, value, { duration: 0.8, ease: 'easeOut' });
    return () => controls.stop();
  }, [count, reduced, value]);
  return <motion.span>{rounded}</motion.span>;
}

export function WeeklyRecap({ me, people, team, isToday }: { me: Profile; people: Profile[]; team: Team; isToday: boolean }) {
  const meId = me.id;
  const prefersReducedMotion = useReducedMotion();
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [progress, setProgress] = useState(0);
  const [shareFile, setShareFile] = useState<File | null>(null);
  const elapsed = useRef(0);
  const touchStart = useRef<number | null>(null);
  const currentWeek = weekStart(todayISO());
  const from = addDays(currentWeek, -7);
  const to = addDays(currentWeek, -1);
  const { data, error, reload } = useLoad<RecapData | null>(
    async () => {
      if (!isToday || !team.weekly_recap_enabled) return null;
      const visibleIds = people.filter((person) => canSee(person, me)).map((person) => person.id);
      const [days, blocks, teamDays] = await Promise.all([
        dayTotals([meId], from, to),
        blockTotals([meId], from, to),
        team.is_personal ? dayTotals([meId], from, to) : dayTotals(visibleIds, from, to),
      ]);
      return { days, blocks, teamDays };
    },
    [isToday, team.weekly_recap_enabled, team.is_personal, meId, people.map((person) => `${person.id}:${person.share_progress}`).join(','), from, to],
  );

  const dayRows: DayStoryRow[] = data ? Array.from({ length: 7 }, (_, index) => {
    const date = addDays(from, index);
    return { date, totals: data.days.find((row) => row.date === date) };
  }) : [];
  const totals = sumTotals(data?.days ?? []);
  const active = activeDays(data?.days ?? []);
  const rate = pct(score(totals));
  const topBlock = mostCompletedBlock(data?.blocks ?? []);
  const bestDay = busiestDay(data?.days ?? []);
  const hasData = totals.total > 0;
  const distinction = data && !team.is_personal ? teamDistinction(data.teamDays, meId) : null;
  const pages = [
    { label: 'Week cover', content: <CoverCard from={from} to={to} active={active} totalDone={totals.done} days={dayRows} /> },
    { label: active >= 5 ? 'Steady week' : rate >= 70 ? 'Completion' : 'Weekly volume', content: <SpotlightCard days={dayRows} active={active} rate={rate} done={totals.done} total={totals.total} half={totals.half} bestDay={bestDay} /> },
    { label: topBlock ? 'Top block' : 'Daily highlight', content: topBlock ? <BlockCard block={topBlock} /> : <DayCard day={bestDay} /> },
    { label: distinction ? 'Team distinction' : 'A week in numbers', content: distinction ? <DistinctionCard distinction={distinction} /> : <WeekNumbersCard active={active} done={totals.done} total={totals.total} bestDay={bestDay} /> },
    { label: 'Weekly rhythm', content: <RhythmCard days={dayRows} active={active} /> },
  ];

  useEffect(() => {
    if (!isToday || !team.weekly_recap_enabled) {
      setOpen(false);
      setPlaying(false);
    }
  }, [isToday, team.weekly_recap_enabled]);

  useEffect(() => {
    if (!data || !hasData) {
      setShareFile(null);
      return;
    }
    let current = true;
    setShareFile(null);
    makeRecapImage({
      from, to, rate, active, done: totals.done, total: totals.total,
      topBlock: topBlock?.[0] ?? null, bestDay: bestDay?.date ?? null, days: dayRows,
    }).then((blob) => {
      if (current) setShareFile(new File([blob], `weekly-recap-${from}.png`, { type: 'image/png' }));
    }).catch(() => {
      if (current) toast('Could not prepare the recap image.', true);
    });
    return () => { current = false; };
  }, [data, hasData, from, to, rate, active, totals.done, totals.total, topBlock?.[0], bestDay?.date]);

  useEffect(() => {
    if (!open || !playing || !hasData || !team.weekly_recap_enabled) return;
    let previous = performance.now();
    const timer = window.setInterval(() => {
      const now = performance.now();
      elapsed.current += now - previous;
      previous = now;
      const nextProgress = Math.min(1, elapsed.current / SLIDE_MS);
      setProgress(nextProgress);
      if (nextProgress < 1) return;
      elapsed.current = 0;
      setProgress(0);
      if (page === pages.length - 1) {
        setPlaying(false);
        setOpen(false);
      } else {
        setPage((current) => current + 1);
      }
    }, 80);
    return () => window.clearInterval(timer);
  }, [open, playing, hasData, page, pages.length, team.weekly_recap_enabled]);

  function startStory() {
    elapsed.current = 0;
    setProgress(0);
    setPage(0);
    setPlaying(!prefersReducedMotion);
    setOpen(true);
  }

  function closeStory() {
    setOpen(false);
    setPlaying(false);
    elapsed.current = 0;
    setProgress(0);
  }

  function move(next: number) {
    if (next >= pages.length) {
      closeStory();
      return;
    }
    elapsed.current = 0;
    setProgress(0);
    setPage(Math.max(0, next));
  }

  async function shareRecap() {
    if (!shareFile) {
      toast('The recap image is still preparing.', true);
      return;
    }
    setPlaying(false);
    const summary = `My week: ${totals.done} of ${totals.total} tasks done, with ${active} active days. ${rangeLabel(from, to)}.`;
    const nav = navigator as Navigator & { canShare?: (data: { files: File[] }) => boolean };
    try {
      if (navigator.share && nav.canShare?.({ files: [shareFile] })) {
        await navigator.share({ files: [shareFile], title: 'Your week, wrapped', text: summary });
      } else if (navigator.share) {
        await navigator.share({ title: 'Your week, wrapped', text: summary });
      } else {
        downloadRecap(shareFile);
        toast('Recap image saved. Share it from your photos.');
      }
    } catch (cause) {
      if ((cause as Error).name !== 'AbortError') toast('Could not share the recap.', true);
    }
  }

  function saveRecap() {
    if (!shareFile) return toast('The recap image is still preparing.', true);
    downloadRecap(shareFile);
    toast('Recap image saved');
  }

  if (!isToday || !team.weekly_recap_enabled) return null;

  return (
    <>
      <section className="glass overflow-hidden rounded-card">
        <button type="button" onClick={startStory} className="flex min-h-12 w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-fill/50">
          <span className="grid size-9 shrink-0 place-items-center rounded-full bg-tint-fill text-tint-ink"><Sparkles className="size-[1.125rem]" /></span>
          <span className="min-w-0 flex-1">
            <span className="block text-body font-semibold">Your week, wrapped</span>
            <span className="block truncate text-sub text-ink-2">{rangeLabel(from, to)}</span>
          </span>
          <ChevronRight className="size-5 shrink-0 text-ink-3" />
        </button>
        {error ? (
          <div className="border-t border-line px-4 py-3">
            <p className="text-sub text-ink-2">Could not load last week’s recap.</p>
            <Button variant="plain" size="bare" className="mt-1 font-semibold" onClick={reload}>Try again</Button>
          </div>
        ) : !data ? (
          <div className="mx-4 mb-4 h-14 animate-pulse rounded-[12px] bg-fill" role="status" aria-label="Loading weekly recap" />
        ) : !hasData ? (
          <p className="border-t border-line px-4 py-3 text-sub text-ink-2">No tasks were recorded last week.</p>
        ) : (
          <div className="grid grid-cols-3 border-t border-line px-4 py-3 text-center">
            <div><p className="text-head font-semibold">{rate}%</p><p className="text-cap text-ink-2">Done</p></div>
            <div><p className="text-head font-semibold">{active}/7</p><p className="text-cap text-ink-2">Active days</p></div>
            <div className="min-w-0"><p className="truncate text-head font-semibold">{topBlock?.[0] ?? 'None'}</p><p className="text-cap text-ink-2">Top block</p></div>
          </div>
        )}
      </section>

      <Dialog.Root open={open} onOpenChange={(next) => next ? setOpen(true) : closeStory()}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-50 bg-bg/70 backdrop-blur-md" />
          <Dialog.Content className="glass-strong fixed inset-0 z-[51] flex h-[100dvh] w-full flex-col overflow-hidden rounded-none pt-[env(safe-area-inset-top,0px)] pb-[env(safe-area-inset-bottom,0px)] outline-none">
            <Dialog.Title className="sr-only">Your week, wrapped</Dialog.Title>
            <Dialog.Description className="sr-only">Five cards summarizing last week’s tracked tasks.</Dialog.Description>
            <header className="flex shrink-0 items-center gap-3 px-4 pt-3 pb-3 sm:px-8">
              <span className="grid size-9 shrink-0 place-items-center rounded-full bg-tint-fill text-tint-ink"><Sparkles className="size-[1.125rem]" /></span>
              <div className="min-w-0 flex-1">
                <h1 className="title-case truncate text-body font-semibold">Your week, wrapped</h1>
                <p className="truncate text-cap text-ink-2">{rangeLabel(from, to)}</p>
              </div>
              {hasData && <Button variant="quiet" size="md" className="px-3" disabled={!shareFile} onClick={shareRecap}><Share2 /> <span className="hidden sm:inline">Share</span></Button>}
              <Button variant="plain" size="icon" aria-label="Close recap" onClick={closeStory}><X /></Button>
            </header>

            {hasData && (
              <div className="grid shrink-0 grid-cols-5 gap-1.5 px-4 sm:px-8" aria-label={`Card ${page + 1} of ${pages.length}`}>
                {pages.map((item, index) => <span key={item.label} className="h-1.5 min-w-0 overflow-hidden rounded-full bg-fill">
                  <span className="block h-full rounded-full bg-tint transition-[width] duration-75" style={{ width: `${index < page ? 100 : index === page ? progress * 100 : 0}%` }} />
                </span>)}
              </div>
            )}

            <main className="flex min-h-0 flex-1 items-stretch justify-center px-3 py-3 sm:px-8 sm:py-5">
              <div className="flex min-h-0 w-full max-w-6xl items-stretch justify-center">
                {error ? (
                  <div className="grid w-full place-items-center rounded-[24px] bg-fill p-6 text-center">
                    <div><p className="text-body">Could not load last week’s recap.</p><Button variant="plain" size="bare" className="mt-2 font-semibold" onClick={reload}>Try again</Button></div>
                  </div>
                ) : !data ? (
                  <div className="w-full animate-pulse rounded-[24px] bg-fill" role="status" aria-label="Loading weekly recap" />
                ) : !hasData ? (
                  <div className="grid w-full place-items-center rounded-[24px] bg-fill p-6 text-center">
                    <div><Sparkles className="mx-auto mb-4 size-8 text-tint" /><h2 className="text-head font-semibold">No recorded week</h2><p className="mt-2 text-sub text-ink-2">There were no tasks recorded from {rangeLabel(from, to)}.</p></div>
                  </div>
                ) : (
                  <div className="w-full" role="group" aria-label={`Recap card ${page + 1} of ${pages.length}`} onTouchStart={(event) => { touchStart.current = event.changedTouches[0]?.clientX ?? null; }} onTouchEnd={(event) => {
                    if (touchStart.current === null) return;
                    const endX = event.changedTouches[0]?.clientX;
                    if (endX === undefined) return;
                    const delta = endX - touchStart.current;
                    if (delta < -48) move(page + 1);
                    if (delta > 48) move(page - 1);
                    touchStart.current = null;
                  }}>
                    <AnimatePresence mode="wait" initial={false}>
                      <motion.div key={page} className="h-full min-h-0 w-full" initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, x: 26, scale: 0.97 }} animate={{ opacity: 1, x: 0, scale: 1 }} exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, x: -20, scale: 0.98 }} transition={{ type: 'spring', stiffness: 280, damping: 30 }}>
                        {pages[page]?.content}
                      </motion.div>
                    </AnimatePresence>
                  </div>
                )}
              </div>
            </main>

            {hasData && (
              <footer className="flex shrink-0 flex-col gap-2 px-4 pt-1 pb-3 sm:px-8 sm:pb-5">
                <div className="flex items-center justify-between gap-2">
                  <Button variant="quiet" size="icon" aria-label="Previous card" disabled={page === 0} onClick={() => move(page - 1)}><ArrowLeft /></Button>
                  <Button variant={playing ? 'quiet' : 'tint'} size="lg" className="max-w-56 flex-1" onClick={() => setPlaying((value) => !value)}>
                    {playing ? <><Pause /> Pause</> : <><Play /> Play</>}
                  </Button>
                  {page < pages.length - 1 ? (
                    <Button variant="quiet" size="icon" aria-label="Next card" onClick={() => move(page + 1)}><ArrowRight /></Button>
                  ) : (
                    <Button variant="quiet" size="icon" aria-label="Finish recap" onClick={closeStory}><Check /></Button>
                  )}
                </div>
                <div className="flex min-h-10 items-center justify-center gap-5">
                  <Button variant="plain" size="md" disabled={!shareFile} onClick={saveRecap}><Download /> Save image</Button>
                  <span className="text-cap text-ink-2" aria-live="polite">{playing ? 'Playing · 20 seconds' : 'Paused'}</span>
                </div>
              </footer>
            )}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
}

function StoryFrame({ eyebrow, children }: { eyebrow: string; children: ReactNode }) {
  const reduced = useReducedMotion();
  return (
    <section className="relative flex h-full min-h-0 w-full flex-col items-center justify-center overflow-y-auto rounded-[24px] bg-fill px-5 py-6 text-center sm:px-10 sm:py-8">
      <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
        <motion.div animate={reduced ? undefined : { rotate: 360 }} transition={{ duration: 28, repeat: Infinity, ease: 'linear' }} className="absolute -top-20 -right-16 size-64 rounded-full border border-tint/15">
          <span className="absolute left-8 top-10 size-4 rounded-full bg-tint-fill" />
          <span className="absolute bottom-12 right-8 size-3 rounded-full bg-tint/40" />
        </motion.div>
        <motion.div animate={reduced ? undefined : { y: [0, -8, 0], rotate: [0, 5, 0] }} transition={{ duration: 6, repeat: Infinity, ease: 'easeInOut' }} className="absolute -bottom-24 -left-20 size-52 rounded-full border border-tint/10 bg-tint-fill/30" />
        <div className="absolute inset-x-8 top-7 h-px bg-line/70" />
      </div>
      <motion.div initial={reduced ? { opacity: 0 } : { opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.42, ease: 'easeOut' }} className="relative z-10 flex w-full flex-col items-center justify-center">
        <p className="label-case text-cap font-semibold text-ink-2">{eyebrow}</p>
        {children}
      </motion.div>
    </section>
  );
}

function CoverCard({ from, to, active, totalDone, days }: { from: string; to: string; active: number; totalDone: number; days: DayStoryRow[] }) {
  return (
    <StoryFrame eyebrow="Your week in routine">
      <div className="relative my-6 grid size-44 place-items-center" aria-label={days.map(({ date, totals }) => `${dayLabel(date)}: ${totals?.done ?? 0} tasks done`).join('; ')} role="img">
        <motion.div animate={{ rotate: 360 }} transition={{ duration: 18, repeat: Infinity, ease: 'linear' }} className="absolute inset-0 rounded-full border border-dashed border-tint/30" />
        <motion.div animate={{ scale: [1, 1.04, 1] }} transition={{ duration: 3, repeat: Infinity, ease: 'easeInOut' }} className="absolute inset-5 rounded-full border border-tint/20 bg-tint-fill/50" />
        <div className="relative grid size-24 place-items-center rounded-full bg-glass-strong shadow-sm">
          <span className="font-display text-title font-bold"><CountUp value={active} /><span className="text-head text-ink-2">/7</span></span>
        </div>
        {days.map(({ date, totals }, index) => {
          const angle = (index / days.length) * Math.PI * 2 - Math.PI / 2;
          const position = 50 + Math.cos(angle) * 45;
          const vertical = 50 + Math.sin(angle) * 45;
          const active = (totals?.done ?? 0) + (totals?.half ?? 0) > 0;
          return <motion.span key={date} initial={{ scale: 0.2, opacity: 0 }} animate={{ scale: 1, opacity: active ? 1 : 0.48 }} transition={{ delay: index * 0.08, type: 'spring', stiffness: 220, damping: 16 }} style={{ left: `${position}%`, top: `${vertical}%` }} className={`absolute size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full ${active ? 'bg-tint' : 'bg-line'}`} />;
        })}
      </div>
      <h2 className="font-display text-large font-bold">{totalDone} tasks done</h2>
      <p className="mt-2 text-body text-ink-2">{rangeLabel(from, to)}</p>
      <p className="mt-4 text-sub text-ink-2">Each orbit point is one day of the week.</p>
    </StoryFrame>
  );
}

function SpotlightCard({ days, active, rate, done, total, half, bestDay }: {
  days: DayStoryRow[];
  active: number;
  rate: number;
  done: number;
  total: number;
  half: number;
  bestDay: DayTotal | null;
}) {
  if (active >= 5) {
    return (
      <StoryFrame eyebrow="Your weekly pattern">
        <div className="my-6 flex items-end gap-2" role="img" aria-label={`${active} active days out of 7`}>
          {days.map(({ date, totals }, index) => <motion.div key={date} initial={{ height: '1rem', opacity: 0.35 }} animate={{ height: totals?.done || totals?.half ? `${3 + Math.min(5, (totals.done + totals.half) / 2)}rem` : '1rem', opacity: 1 }} transition={{ delay: index * 0.08, type: 'spring', stiffness: 180, damping: 20 }} className={`w-7 rounded-full ${totals?.done || totals?.half ? 'bg-tint' : 'bg-line'}`} />)}
        </div>
        <h2 className="font-display text-large font-bold">A steady week</h2>
        <p className="mt-2 max-w-sm text-body text-ink-2">You had tasks recorded on {active} of 7 days.</p>
      </StoryFrame>
    );
  }
  if (rate >= 70) return <CompletionCard rate={rate} done={done} total={total} half={half} />;
  return (
    <StoryFrame eyebrow="Your week at a glance">
      <div className="relative my-7 grid size-40 place-items-center">
        <motion.div initial={{ scale: 0.7, rotate: -20 }} animate={{ scale: 1, rotate: 0 }} transition={{ type: 'spring', stiffness: 140, damping: 16 }} className="absolute inset-0 rounded-[35%] border border-tint/25 bg-tint-fill/50" />
        <motion.div initial={{ scale: 0.6 }} animate={{ scale: 1 }} transition={{ delay: 0.12, type: 'spring', stiffness: 180, damping: 18 }} className="absolute inset-5 rounded-[30%] border border-tint/20" />
        <span className="relative font-display text-title font-bold"><CountUp value={done} /></span>
      </div>
      <h2 className="font-display text-large font-bold">Tasks marked done</h2>
      <p className="mt-2 text-body text-ink-2">{total} tasks were recorded across {active} active {active === 1 ? 'day' : 'days'}.</p>
      {half > 0 && <p className="mt-3 text-sub text-ink-2">{half} half-done {half === 1 ? 'task counted' : 'tasks counted'} as half.</p>}
      {bestDay && <p className="mt-2 text-sub text-ink-2">Your fullest day was {dayLabel(bestDay.date)}.</p>}
    </StoryFrame>
  );
}

function DistinctionCard({ distinction }: { distinction: TeamDistinction }) {
  return (
    <StoryFrame eyebrow="Your team distinction">
      <div className="relative my-7 grid size-40 place-items-center">
        <motion.div initial={{ scale: 0.5, rotate: -28 }} animate={{ scale: 1, rotate: 0 }} transition={{ type: 'spring', stiffness: 130, damping: 15 }} className="absolute inset-1 rounded-full border border-tint/30 bg-tint-fill/60" />
        <motion.div initial={{ scale: 0.45 }} animate={{ scale: 1 }} transition={{ delay: 0.1, type: 'spring', stiffness: 170, damping: 18 }} className="absolute inset-5 rounded-full border border-tint/20" />
        <motion.div initial={{ y: 14, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ delay: 0.2, type: 'spring', stiffness: 180, damping: 18 }} className="relative grid size-20 place-items-center rounded-full bg-tint-fill text-tint-ink"><Award className="size-10" strokeWidth={1.5} /></motion.div>
      </div>
      <h2 className="max-w-lg font-display text-large font-bold">{distinction.title}</h2>
      <p className="mt-3 max-w-md text-body text-ink-2">{distinction.detail}</p>
      <p className="mt-4 text-cap text-ink-2">Compared with teammates sharing their progress.</p>
    </StoryFrame>
  );
}

function WeekNumbersCard({ active, done, total, bestDay }: { active: number; done: number; total: number; bestDay: DayTotal | null }) {
  return (
    <StoryFrame eyebrow="Your week at a glance">
      <div className="my-7 grid grid-cols-2 gap-3 sm:gap-5">
        <div className="min-w-32 rounded-2xl border border-line bg-glass/70 p-5">
          <p className="font-display text-title font-bold"><CountUp value={active} /><span className="text-head text-ink-2">/7</span></p>
          <p className="mt-1 text-sub text-ink-2">Active days</p>
        </div>
        <div className="min-w-32 rounded-2xl border border-line bg-glass/70 p-5">
          <p className="font-display text-title font-bold"><CountUp value={done} /></p>
          <p className="mt-1 text-sub text-ink-2">Tasks done</p>
        </div>
      </div>
      <h2 className="font-display text-large font-bold">{bestDay ? dayLabel(bestDay.date) : 'No single peak day'}</h2>
      <p className="mt-2 text-body text-ink-2">{total} tasks were recorded this week.</p>
    </StoryFrame>
  );
}

function CompletionCard({ rate, done, total, half }: { rate: number; done: number; total: number; half: number }) {
  return (
    <StoryFrame eyebrow="Completion rate">
      <motion.div initial={{ scale: 0.75, rotate: -30 }} animate={{ scale: 1, rotate: 0 }} transition={{ type: 'spring', stiffness: 120, damping: 16 }} className="my-5">
        <Ring value={rate / 100} size={160} stroke={11} label={`${rate}% of tasks completed`}>
          <span className="font-display text-large font-bold"><CountUp value={rate} />%</span>
        </Ring>
      </motion.div>
      <h2 className="mt-4 text-head font-semibold">{done} of {total} tasks done</h2>
      <p className="mt-2 text-sub text-ink-2">{half ? `${half} half-done ${half === 1 ? 'task counted' : 'tasks counted'} as half.` : 'Based on tasks recorded in your days.'}</p>
    </StoryFrame>
  );
}

function DayCard({ day }: { day: DayTotal | null }) {
  return (
    <StoryFrame eyebrow="Your fullest day">
      {day ? <>
        <div className="relative my-6 grid size-36 place-items-center">
          <motion.div initial={{ scale: 0.6, rotate: -35 }} animate={{ scale: 1, rotate: 0 }} transition={{ type: 'spring', stiffness: 130, damping: 16 }} className="absolute inset-0 rounded-[32%] border border-tint/25 bg-tint-fill/50" />
          <div className="relative grid size-24 place-items-center rounded-full bg-glass-strong">
            <span className="font-display text-large font-bold"><CountUp value={day.done} /></span>
            <span className="text-cap text-ink-2">tasks</span>
          </div>
        </div>
        <h2 className="font-display text-large font-bold">{dayLabel(day.date)}</h2>
        <p className="mt-2 text-body text-ink-2">Your fullest day by tasks marked done.</p>
      </> : <>
        <div className="mb-3 grid size-16 place-items-center rounded-full bg-tint-fill text-tint-ink"><Sparkles className="size-7" /></div>
        <h2 className="font-display text-large font-bold">No single fullest day</h2>
        <p className="mt-2 text-body text-ink-2">More than one day shared the highest count, or no tasks were marked done.</p>
      </>}
    </StoryFrame>
  );
}

function BlockCard({ block }: { block: [string, number] | null }) {
  return (
    <StoryFrame eyebrow="Your top routine block">
      {block ? <>
        <div className="my-6 grid size-36 place-items-center rounded-[34%] border border-tint/25 bg-tint-fill/50">
          <div className="grid size-24 place-items-center rounded-full bg-glass-strong">
            <span className="font-display text-title font-bold"><CountUp value={block[1]} /></span>
            <span className="text-cap text-ink-2">tasks done</span>
          </div>
        </div>
        <h2 className="max-w-full break-words font-display text-large font-bold">{block[0]}</h2>
        <div className="mt-4 flex gap-2" aria-hidden="true">{Array.from({ length: Math.min(block[1], 7) }, (_, index) => <motion.span key={index} initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ delay: index * 0.07, type: 'spring', stiffness: 200 }} className="size-2.5 rounded-full bg-tint" />)}</div>
        <p className="mt-3 text-body text-ink-2">Your most completed routine block.</p>
      </> : <>
        <div className="mb-4 grid size-16 place-items-center rounded-full bg-tint-fill text-tint-ink"><Sparkles className="size-7" /></div>
        <h2 className="font-display text-large font-bold">No clear top block</h2>
        <p className="mt-2 text-body text-ink-2">No one block had more tasks marked done than every other block.</p>
      </>}
    </StoryFrame>
  );
}

function RhythmCard({ days, active }: { days: DayStoryRow[]; active: number }) {
  const maxDone = Math.max(1, ...days.map((day) => day.totals?.done ?? 0));
  return (
    <StoryFrame eyebrow="Your weekly rhythm">
      <div className="flex h-36 w-full max-w-md items-end justify-center gap-2.5 sm:h-52 sm:gap-4" role="img" aria-label={days.map(({ date, totals }) => `${dayLabel(date)}: ${totals?.done ?? 0} tasks done`).join('; ')}>
        {days.map(({ date, totals }, index) => {
          const done = totals?.done ?? 0;
          const height = Math.max(8, Math.round((done / maxDone) * 100));
          return (
            <div key={date} className="flex h-full flex-1 flex-col items-center justify-end gap-2">
              <motion.div initial={{ height: '4%' }} animate={{ height: `${height}%` }} transition={{ delay: index * 0.07, type: 'spring', stiffness: 150, damping: 18 }} className={`w-full max-w-10 rounded-t-full ${done ? 'bg-tint' : 'bg-line'}`} />
              <span className="text-cap text-ink-2">{fromISO(date).toLocaleDateString('en-GB', { weekday: 'narrow' })}</span>
            </div>
          );
        })}
      </div>
      <h2 className="mt-4 text-head font-semibold">{active} active {active === 1 ? 'day' : 'days'}</h2>
      <p className="mt-2 text-sub text-ink-2">Bar height shows tasks marked done each day.</p>
    </StoryFrame>
  );
}

function downloadRecap(file: File) {
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

async function makeRecapImage(data: RecapImageData): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = 1080;
  canvas.height = 1920;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas is unavailable');

  const styles = getComputedStyle(document.documentElement);
  const bg = styles.getPropertyValue('--bg').trim();
  const panel = styles.getPropertyValue('--glass-strong').trim();
  const ink = styles.getPropertyValue('--ink').trim();
  const muted = styles.getPropertyValue('--ink-2').trim();
  const line = styles.getPropertyValue('--line').trim();
  const tint = styles.getPropertyValue('--tint').trim();
  const font = styles.getPropertyValue('--font').trim() || 'system-ui, sans-serif';

  context.fillStyle = bg;
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.globalAlpha = 0.12;
  context.fillStyle = tint;
  context.beginPath();
  context.arc(920, 200, 240, 0, Math.PI * 2);
  context.fill();
  context.globalAlpha = 1;
  context.fillStyle = panel;
  context.beginPath();
  context.roundRect(56, 56, 968, 1808, 56);
  context.fill();

  context.fillStyle = tint;
  context.font = `600 34px ${font}`;
  context.fillText('YOUR WEEK, WRAPPED', 112, 174);
  context.fillStyle = ink;
  context.font = `700 82px ${font}`;
  context.fillText(rangeLabel(data.from, data.to), 112, 280, 820);

  context.strokeStyle = line;
  context.lineWidth = 2;
  context.beginPath();
  context.moveTo(112, 340);
  context.lineTo(968, 340);
  context.stroke();

  context.fillStyle = tint;
  context.font = `700 220px ${font}`;
  context.fillText(`${data.rate}%`, 112, 620);
  context.fillStyle = muted;
  context.font = `500 42px ${font}`;
  context.fillText('completion rate', 120, 690);
  context.fillStyle = ink;
  context.font = `600 48px ${font}`;
  context.fillText(`${data.done} of ${data.total} tasks done`, 112, 790, 850);

  context.fillStyle = muted;
  context.font = `600 34px ${font}`;
  context.fillText('ACTIVE DAYS', 112, 930);
  context.fillStyle = ink;
  context.font = `700 84px ${font}`;
  context.fillText(`${data.active} / 7`, 112, 1030);

  context.fillStyle = muted;
  context.font = `600 34px ${font}`;
  context.fillText('FULLEST DAY', 540, 930);
  context.fillStyle = ink;
  context.font = `700 50px ${font}`;
  context.fillText(data.bestDay ? dayLabel(data.bestDay) : 'No tasks done', 540, 1005, 420);
  if (data.bestDay) {
    const count = data.days.find((day) => day.date === data.bestDay)?.totals?.done ?? 0;
    context.fillStyle = muted;
    context.font = `500 34px ${font}`;
    context.fillText(`${count} tasks marked done`, 540, 1060, 420);
  }

  context.fillStyle = muted;
  context.font = `600 34px ${font}`;
  context.fillText('YOUR WEEKLY RHYTHM', 112, 1190);
  const chartBottom = 1570;
  const maxDone = Math.max(1, ...data.days.map((day) => day.totals?.done ?? 0));
  const chartWidth = 820;
  const gap = 36;
  const barWidth = (chartWidth - gap * 6) / 7;
  data.days.forEach(({ date, totals }, index) => {
    const done = totals?.done ?? 0;
    const height = Math.max(done ? 22 : 10, Math.round((done / maxDone) * 280));
    const x = 130 + index * (barWidth + gap);
    context.fillStyle = done ? tint : line;
    context.beginPath();
    context.roundRect(x, chartBottom - height, barWidth, height, [barWidth / 2, barWidth / 2, 0, 0]);
    context.fill();
    context.fillStyle = muted;
    context.font = `500 28px ${font}`;
    context.textAlign = 'center';
    context.fillText(fromISO(date).toLocaleDateString('en-GB', { weekday: 'narrow' }), x + barWidth / 2, chartBottom + 56);
  });
  context.textAlign = 'left';

  context.strokeStyle = line;
  context.beginPath();
  context.moveTo(112, 1710);
  context.lineTo(968, 1710);
  context.stroke();
  context.fillStyle = muted;
  context.font = `500 30px ${font}`;
  context.fillText(data.topBlock ? `Top block: ${data.topBlock}` : 'No single top block', 112, 1780, 850);

  return new Promise((resolve, reject) => canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('Could not export recap image')), 'image/png'));
}
