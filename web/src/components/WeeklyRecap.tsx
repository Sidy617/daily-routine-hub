import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { AnimatePresence, animate, motion, useMotionValue, useReducedMotion, useTransform } from 'motion/react';
import { ArrowLeft, ArrowRight, Check, ChevronRight, Sparkles, X } from 'lucide-react';
import { blockTotals, dayTotals } from '@/lib/api';
import { addDays, dayLabel, fromISO, rangeLabel, todayISO, weekStart } from '@/lib/dates';
import { activeDays, pct, score, sumTotals } from '@/lib/stats';
import { useLoad } from '@/lib/hooks';
import type { BlockTotal, DayTotal, Team } from '@/lib/types';
import { Ring } from '@/components/Ring';
import { Button } from '@/components/ui/button';
import { Sheet } from '@/components/ui/sheet';

type RecapData = { days: DayTotal[]; blocks: BlockTotal[] };

function mostCompletedBlock(blocks: BlockTotal[]) {
  const totals = new Map<string, number>();
  for (const block of blocks) totals.set(block.name, (totals.get(block.name) ?? 0) + block.done);
  return [...totals].filter(([, done]) => done > 0).sort((a, b) => b[1] - a[1])[0] ?? null;
}

function busiestDay(days: DayTotal[]) {
  return [...days].filter((day) => day.done > 0).sort((a, b) => b.done - a.done || a.date.localeCompare(b.date))[0] ?? null;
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

export function WeeklyRecap({ meId, team, isToday }: { meId: string; team: Team; isToday: boolean }) {
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState(0);
  const touchStart = useRef<number | null>(null);
  const currentWeek = weekStart(todayISO());
  const from = addDays(currentWeek, -7);
  const to = addDays(currentWeek, -1);
  const { data, error, reload } = useLoad<RecapData | null>(
    async () => {
      if (!isToday || !team.weekly_recap_enabled) return null;
      const [days, blocks] = await Promise.all([dayTotals([meId], from, to), blockTotals([meId], from, to)]);
      return { days, blocks };
    },
    [isToday, team.weekly_recap_enabled, meId, from, to],
  );

  if (!isToday || !team.weekly_recap_enabled) return null;
  const dayRows = data ? Array.from({ length: 7 }, (_, index) => {
    const date = addDays(from, index);
    return { date, totals: data.days.find((row) => row.date === date) };
  }) : [];
  const totals = sumTotals(data?.days ?? []);
  const active = activeDays(data?.days ?? []);
  const rate = pct(score(totals));
  const topBlock = mostCompletedBlock(data?.blocks ?? []);
  const bestDay = busiestDay(data?.days ?? []);
  const pages = [
    { label: 'Week cover', content: <CoverCard from={from} to={to} active={active} totalDone={totals.done} days={dayRows} /> },
    { label: 'Completion', content: <CompletionCard rate={rate} done={totals.done} total={totals.total} half={totals.half} /> },
    { label: 'Busiest day', content: <DayCard day={bestDay} /> },
    { label: 'Top block', content: <BlockCard block={topBlock} /> },
    { label: 'Weekly rhythm', content: <RhythmCard days={dayRows} active={active} /> },
  ];
  const hasData = totals.total > 0;

  function move(next: number) {
    setPage(Math.max(0, Math.min(pages.length - 1, next)));
  }

  return (
    <>
      <section className="glass overflow-hidden rounded-card">
        <button type="button" onClick={() => { setPage(0); setOpen(true); }} className="flex min-h-12 w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-fill/50">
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

      <Sheet
        open={open}
        onOpenChange={setOpen}
        title="Your week, wrapped"
        description={rangeLabel(from, to)}
        right={<Button variant="plain" size="icon" aria-label="Close recap" onClick={() => setOpen(false)}><X /></Button>}
      >
        {error ? (
          <div className="py-8 text-center">
            <p className="text-sub text-ink-2">Could not load last week’s recap.</p>
            <Button variant="plain" size="bare" className="mt-2 font-semibold" onClick={reload}>Try again</Button>
          </div>
        ) : !data ? (
          <div className="h-80 animate-pulse rounded-[24px] bg-fill" role="status" aria-label="Loading weekly recap" />
        ) : !hasData ? (
          <div className="grid min-h-[22rem] place-items-center rounded-[24px] bg-fill p-6 text-center">
            <div><Sparkles className="mx-auto mb-4 size-8 text-tint" /><h2 className="text-head font-semibold">No recorded week</h2><p className="mt-2 text-sub text-ink-2">There were no tasks recorded from {rangeLabel(from, to)}.</p></div>
          </div>
        ) : (
          <div role="group" aria-label={`Recap story, card ${page + 1} of ${pages.length}`} onTouchStart={(event) => { touchStart.current = event.changedTouches[0]?.clientX ?? null; }} onTouchEnd={(event) => {
            if (touchStart.current === null) return;
            const endX = event.changedTouches[0]?.clientX;
            if (endX === undefined) return;
            const delta = endX - touchStart.current;
            if (delta < -48) move(page + 1);
            if (delta > 48) move(page - 1);
            touchStart.current = null;
          }}>
            <div className="mb-4 flex gap-1.5" aria-label={`Story ${page + 1} of ${pages.length}`}>
              {pages.map((item, index) => <span key={item.label} className={`h-1.5 flex-1 rounded-full ${index <= page ? 'bg-tint' : 'bg-fill'}`} />)}
            </div>
            <AnimatePresence mode="wait" initial={false}>
              <motion.div key={page} initial={{ opacity: 0, x: 22, scale: 0.985 }} animate={{ opacity: 1, x: 0, scale: 1 }} exit={{ opacity: 0, x: -18, scale: 0.985 }} transition={{ type: 'spring', stiffness: 300, damping: 30 }}>
                {pages[page]?.content}
              </motion.div>
            </AnimatePresence>
            <div className="mt-4 flex items-center justify-between gap-3">
              <Button variant="quiet" size="lg" disabled={page === 0} onClick={() => move(page - 1)}><ArrowLeft /> Previous</Button>
              {page < pages.length - 1 ? (
                <Button variant="tint" size="lg" onClick={() => move(page + 1)}>Next <ArrowRight /></Button>
              ) : (
                <Button variant="tint" size="lg" onClick={() => setOpen(false)}><Check /> Done</Button>
              )}
            </div>
          </div>
        )}
      </Sheet>
    </>
  );
}

function StoryFrame({ eyebrow, children }: { eyebrow: string; children: ReactNode }) {
  return (
    <section className="relative grid min-h-[22rem] overflow-hidden rounded-[24px] bg-fill p-6 text-center sm:p-8">
      <div aria-hidden className="pointer-events-none absolute -top-12 -right-12 size-40 rounded-full bg-tint-fill opacity-60" />
      <div className="relative z-10 flex flex-col items-center justify-center">
        <p className="label-case text-cap font-semibold text-ink-2">{eyebrow}</p>
        {children}
      </div>
    </section>
  );
}

function CoverCard({ from, to, active, totalDone, days }: { from: string; to: string; active: number; totalDone: number; days: { date: string; totals: DayTotal | undefined }[] }) {
  return (
    <StoryFrame eyebrow="Your week in routine">
      <div className="my-5 flex h-12 items-center gap-2.5" aria-label={days.map(({ date, totals }) => `${dayLabel(date)}: ${totals?.done ?? 0} tasks done`).join('; ')} role="img">
        {days.map(({ date, totals }, index) => <motion.span key={date} initial={{ scale: 0.5, opacity: 0.25 }} animate={{ scale: 1, opacity: totals?.done ? 1 : 0.45 }} transition={{ delay: index * 0.06, type: 'spring', stiffness: 240, damping: 18 }} className={`size-4 rounded-full ${totals?.done ? 'bg-tint' : 'bg-line'}`} />)}
      </div>
      <h2 className="font-display text-large font-bold">{active} active {active === 1 ? 'day' : 'days'}</h2>
      <p className="mt-2 text-body text-ink-2">{rangeLabel(from, to)}</p>
      <p className="mt-5 text-sub text-ink-2"><CountUp value={totalDone} /> tasks marked done</p>
    </StoryFrame>
  );
}

function CompletionCard({ rate, done, total, half }: { rate: number; done: number; total: number; half: number }) {
  return (
    <StoryFrame eyebrow="Completion rate">
      <Ring value={rate / 100} size={156} stroke={10} label={`${rate}% of tasks completed`}>
        <span className="font-display text-large font-bold">{rate}%</span>
      </Ring>
      <h2 className="mt-5 text-head font-semibold">{done} of {total} tasks done</h2>
      <p className="mt-2 text-sub text-ink-2">{half ? `${half} half-done ${half === 1 ? 'task counted' : 'tasks counted'} as half.` : 'Based on tasks recorded in your days.'}</p>
    </StoryFrame>
  );
}

function DayCard({ day }: { day: DayTotal | null }) {
  return (
    <StoryFrame eyebrow="Your fullest day">
      {day ? <>
        <div className="mb-3 grid size-16 place-items-center rounded-full bg-tint-fill text-tint-ink"><span className="font-display text-title font-bold">{fromISO(day.date).toLocaleDateString('en-GB', { weekday: 'short' }).slice(0, 1)}</span></div>
        <h2 className="font-display text-large font-bold">{dayLabel(day.date)}</h2>
        <p className="mt-2 text-body text-ink-2">{day.done} {day.done === 1 ? 'task' : 'tasks'} marked done</p>
      </> : <>
        <div className="mb-3 grid size-16 place-items-center rounded-full bg-tint-fill text-tint-ink"><Sparkles className="size-7" /></div>
        <h2 className="font-display text-large font-bold">No tasks marked done</h2>
        <p className="mt-2 text-body text-ink-2">There is no busiest day in the recorded data.</p>
      </>}
    </StoryFrame>
  );
}

function BlockCard({ block }: { block: [string, number] | null }) {
  return (
    <StoryFrame eyebrow="Your top routine block">
      <div className="mb-4 grid size-16 place-items-center rounded-full bg-tint-fill text-tint-ink"><Sparkles className="size-7" /></div>
      {block ? <>
        <h2 className="font-display text-large font-bold">{block[0]}</h2>
        <p className="mt-2 text-body text-ink-2">{block[1]} {block[1] === 1 ? 'task' : 'tasks'} marked done here</p>
      </> : <>
        <h2 className="font-display text-large font-bold">No top block yet</h2>
        <p className="mt-2 text-body text-ink-2">No tasks were marked done inside a routine block.</p>
      </>}
    </StoryFrame>
  );
}

function RhythmCard({ days, active }: { days: { date: string; totals: DayTotal | undefined }[]; active: number }) {
  return (
    <StoryFrame eyebrow="Your weekly rhythm">
      <div className="flex h-40 w-full max-w-xs items-end justify-center gap-2.5" role="img" aria-label={days.map(({ date, totals }) => `${dayLabel(date)}: ${totals?.done ?? 0} tasks done`).join('; ')}>
        {days.map(({ date, totals }, index) => {
          const done = totals?.done ?? 0;
          const height = Math.max(8, Math.round((done / Math.max(1, ...days.map((day) => day.totals?.done ?? 0))) * 100));
          return (
            <div key={date} className="flex h-full flex-1 flex-col items-center justify-end gap-2">
              <motion.div initial={{ height: '4%' }} animate={{ height: `${height}%` }} transition={{ delay: index * 0.07, type: 'spring', stiffness: 150, damping: 18 }} className={`w-full max-w-8 rounded-t-full ${done ? 'bg-tint' : 'bg-line'}`} />
              <span className="text-cap text-ink-2">{fromISO(date).toLocaleDateString('en-GB', { weekday: 'narrow' })}</span>
            </div>
          );
        })}
      </div>
      <h2 className="mt-5 text-head font-semibold">{active} active {active === 1 ? 'day' : 'days'}</h2>
      <p className="mt-2 text-sub text-ink-2">Bar height shows tasks marked done each day.</p>
    </StoryFrame>
  );
}
