import { useState } from 'react';
import { ChevronRight, Sparkles } from 'lucide-react';
import { blockTotals, dayTotals } from '@/lib/api';
import { addDays, dayLabel, rangeLabel, todayISO, weekStart } from '@/lib/dates';
import { activeDays, pct, score, sumTotals } from '@/lib/stats';
import { useLoad } from '@/lib/hooks';
import type { BlockTotal, DayTotal, Team } from '@/lib/types';
import { Button } from '@/components/ui/button';
import { Sheet } from '@/components/ui/sheet';

type RecapData = { days: DayTotal[]; blocks: BlockTotal[] };

function mostCompletedBlock(blocks: BlockTotal[]) {
  const totals = new Map<string, number>();
  for (const block of blocks) totals.set(block.name, (totals.get(block.name) ?? 0) + block.done);
  return [...totals].filter(([, done]) => done > 0).sort((a, b) => b[1] - a[1])[0] ?? null;
}

export function WeeklyRecap({ meId, team, isToday }: { meId: string; team: Team; isToday: boolean }) {
  const [open, setOpen] = useState(false);
  const thisWeek = weekStart(todayISO());
  const from = addDays(thisWeek, -7);
  const to = addDays(thisWeek, -1);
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
  const sum = sumTotals(data?.days ?? []);
  const active = activeDays(data?.days ?? []);
  const topBlock = mostCompletedBlock(data?.blocks ?? []);

  return (
    <>
      <section className="glass overflow-hidden rounded-card">
        <button type="button" onClick={() => setOpen(true)} className="flex min-h-12 w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-fill/50">
          <span className="grid size-9 shrink-0 place-items-center rounded-full bg-tint-fill text-tint-ink"><Sparkles className="size-[1.125rem]" /></span>
          <span className="min-w-0 flex-1">
            <span className="block text-body font-semibold">Last week, in review</span>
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
        ) : sum.total === 0 ? (
          <p className="border-t border-line px-4 py-3 text-sub text-ink-2">No tasks were recorded last week.</p>
        ) : (
          <div className="grid grid-cols-3 border-t border-line px-4 py-3 text-center">
            <div><p className="text-head font-semibold">{pct(score(sum))}%</p><p className="text-cap text-ink-2">Done</p></div>
            <div><p className="text-head font-semibold">{active}/7</p><p className="text-cap text-ink-2">Active days</p></div>
            <div className="min-w-0"><p className="truncate text-head font-semibold">{topBlock?.[0] ?? 'None'}</p><p className="text-cap text-ink-2">Top block</p></div>
          </div>
        )}
      </section>
      <Sheet open={open} onOpenChange={setOpen} title="Last week, in review" description={rangeLabel(from, to)}>
        {error ? (
          <div className="py-3 text-center">
            <p className="text-sub text-ink-2">Could not load last week’s recap.</p>
            <Button variant="plain" size="bare" className="mt-2 font-semibold" onClick={reload}>Try again</Button>
          </div>
        ) : !data ? (
          <div className="h-32 animate-pulse rounded-card bg-fill" role="status" aria-label="Loading weekly recap" />
        ) : sum.total === 0 ? (
          <p className="py-5 text-center text-sub text-ink-2">No tasks were recorded last week.</p>
        ) : (
          <div>
            <div className="grid grid-cols-3 gap-2 rounded-card bg-fill p-3 text-center">
              <div><p className="text-head font-semibold">{pct(score(sum))}%</p><p className="text-cap text-ink-2">Done</p></div>
              <div><p className="text-head font-semibold">{active}/7</p><p className="text-cap text-ink-2">Active days</p></div>
              <div><p className="text-head font-semibold">{sum.done}</p><p className="text-cap text-ink-2">Tasks done</p></div>
            </div>
            {topBlock && <p className="mt-3 rounded-card bg-fill px-4 py-3 text-sub text-ink-2">Most completed tasks: <span className="font-semibold text-ink">{topBlock[0]}</span> ({topBlock[1]}).</p>}
            <h2 className="label-case mt-5 mb-1 px-2 text-sub font-medium text-ink-2">Each day</h2>
            <ul className="divide-y divide-line">
              {dayRows.map(({ date, totals }) => (
                <li key={date} className="flex min-h-12 items-center gap-3 px-2 py-2">
                  <span className="min-w-0 flex-1 text-body">{dayLabel(date)}</span>
                  <span className="tabular text-sub text-ink-2">{totals?.total ? `${totals.done} done${totals.half ? `, ${totals.half} half` : ''} of ${totals.total}` : 'No tasks tracked'}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </Sheet>
    </>
  );
}
