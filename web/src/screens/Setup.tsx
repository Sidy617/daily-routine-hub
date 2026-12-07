import { useState, type ReactNode } from 'react';
import { motion } from 'motion/react';
import { addStarterBlocks, createPersonalSpace, createTeam, joinTeam, setTeamSharing } from '@/lib/api';
import type { Profile, Team } from '@/lib/types';
import { cn } from '@/lib/utils';
import { Brand } from '@/components/Brand';
import { Button } from '@/components/ui/button';
import { Input, Label } from '@/components/ui/field';
import { toast } from '@/components/ui/toast';

/** First run, one question at a time: team, sharing, then the shape of the day. */
export function Setup({ profile, team, hasBlocks, onDone }: { profile: Profile; team: Team | null; hasBlocks: boolean; onDone: () => void }) {
  if (!team) return <TeamStep profile={profile} onDone={onDone} />;
  if (profile.share_progress === null) return <ShareStep team={team} onDone={onDone} />;
  if (!hasBlocks) return <BlocksStep profile={profile} onDone={onDone} />;
  return null;
}

function Shell({ step, title, sub, children }: { step: number; title: string; sub: string; children: ReactNode }) {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-[26.25rem] flex-col justify-center px-5 pt-[calc(env(safe-area-inset-top,0px)+24px)] pb-10">
      <Brand size="md" />
      <motion.div key={step} initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }} className="glass mt-6 rounded-[28px] p-5">
        <div className="mb-4 flex gap-1.5" aria-label={`Step ${step} of 3`}>
          {[1, 2, 3].map((n) => (
            <span key={n} className={cn('h-1 flex-1 rounded-full transition-colors', n <= step ? 'bg-tint' : 'bg-fill')} />
          ))}
        </div>
        <h1 className="title-case text-title font-semibold">{title}</h1>
        <p className="mt-1 text-sub text-ink-2">{sub}</p>
        <div className="mt-5">{children}</div>
      </motion.div>
    </main>
  );
}

function useRun() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      const m = (e as Error).message || 'Something went wrong';
      setError(m === 'invite not found' ? 'That invite link is not right. Ask for a new one.' : m);
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run };
}

function TeamStep({ profile, onDone }: { profile: Profile; onDone: () => void }) {
  const [link, setLink] = useState('');
  const [name, setName] = useState('');
  const [mode, setMode] = useState<'private' | 'create' | 'join'>('private');
  const { busy, error, run } = useRun();
  const code = (/join=([a-f0-9]+)/i.exec(link) ?? /^([a-f0-9]{8,})$/i.exec(link.trim()))?.[1] ?? '';
  return (
    <Shell step={1} title={mode === 'private' ? 'Choose your space' : mode === 'create' ? 'Start a team' : 'Join a team'} sub={mode === 'private' ? 'Keep your routine private, or use an invite to join a team.' : mode === 'create' ? 'Only people you invite can join.' : 'Paste a team invite link.'}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          run(async () => {
            let teamId: string;
            if (mode === 'private') {
              teamId = await createPersonalSpace();
              toast('Your private space is ready');
            } else if (mode === 'create') {
              teamId = await createTeam(name.trim());
              toast('Your team is ready');
            } else {
              const result = await joinTeam(code);
              teamId = result.teamId;
              toast(result.alreadyMember ? `You're already on ${result.teamName}` : `You're now on ${result.teamName}`);
            }
            try {
              localStorage.setItem(`active-team:${profile.id}`, teamId);
            } catch {
              // Team selection remains usable for this session.
            }
            onDone();
          });
        }}
      >
        {mode === 'create' ? (
          <div>
            <Label htmlFor="team">Team name</Label>
            <Input id="team" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
          </div>
        ) : mode === 'join' ? (
          <div>
            <Label htmlFor="invite">Invite link</Label>
            <Input id="invite" value={link} onChange={(e) => setLink(e.target.value)} inputMode="url" />
          </div>
        ) : <p className="text-sub text-ink-2">Your private space is visible only to you.</p>}
        {error && <p className="px-1 text-sub text-danger">{error}</p>}
        <Button variant="tint" size="lg" type="submit" disabled={busy || (mode === 'create' && !name.trim()) || (mode === 'join' && !code)}>
          {mode === 'private' ? 'Use privately' : mode === 'create' ? 'Create team' : 'Join team'}
        </Button>
      </form>
      <div className="mt-3 flex justify-center gap-4 text-sub font-semibold text-tint">
        {mode !== 'create' && <button type="button" onClick={() => setMode('create')}>Create a team</button>}
        {mode !== 'join' && <button type="button" onClick={() => setMode('join')}>Join with an invite</button>}
        {mode !== 'private' && <button type="button" onClick={() => setMode('private')}>Use privately</button>}
      </div>
    </Shell>
  );
}

function ShareStep({ team, onDone }: { team: Team; onDone: () => void }) {
  const { busy, error, run } = useRun();
  const choose = (share: boolean) =>
    run(async () => {
      await setTeamSharing(team.id, share);
      onDone();
    });
  return (
    <Shell step={2} title={`Let ${team.name} see your days?`} sub="Your tasks, how far you got, and your evening review. You can change this any time in Me.">
      <div className="space-y-2">
        <Button variant="tint" size="lg" disabled={busy} onClick={() => choose(true)}>
          Share with my team
        </Button>
        <Button variant="quiet" size="lg" disabled={busy} onClick={() => choose(false)}>
          Keep them to myself
        </Button>
      </div>
      {error && <p className="mt-3 px-1 text-sub text-danger">{error}</p>}
    </Shell>
  );
}

function BlocksStep({ profile, onDone }: { profile: Profile; onDone: () => void }) {
  const { busy, error, run } = useRun();
  const starter: [string, string][] = [
    ['06:00', 'Morning'],
    ['07:00', 'Study'],
    ['16:00', 'Build'],
    ['20:00', 'Practice'],
    ['23:30', 'Review'],
  ];
  return (
    <Shell step={3} title="Shape your day" sub="Start from five blocks and change them any time, or set your own.">
      <ol className="mb-4 divide-y divide-line overflow-hidden rounded-[16px] bg-fill">
        {starter.map(([t, n]) => (
          <li key={t} className="flex items-center gap-4 px-4 py-2.5">
            <span className="tabular w-12 text-sub text-ink-2">{t}</span>
            <span className="text-body font-medium">{n}</span>
          </li>
        ))}
      </ol>
      <div className="space-y-2">
        <Button
          variant="tint"
          size="lg"
          disabled={busy}
          onClick={() =>
            run(async () => {
              await addStarterBlocks(profile.id);
              onDone();
            })
          }
        >
          Use these five
        </Button>
        <Button variant="quiet" size="lg" asChild>
          <a
            href="#/me/day"
            onClick={() => {
              try {
                localStorage.setItem(`setup-done:${profile.id}`, '1');
              } catch {
                // fine: they land in My day either way
              }
              onDone();
            }}
          >
            Set my own
          </a>
        </Button>
      </div>
      {error && <p className="mt-3 px-1 text-sub text-danger">{error}</p>}
    </Shell>
  );
}
