import { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import { Lock, Plus, SunMedium, UserRound, Users } from 'lucide-react';
import { db, getBlocks, getProfile, joinTeam, myTeam, teamPeople } from './lib/api';
import { go, useOnReturn, useRoute } from './lib/hooks';
import { useHereNow } from './lib/live';
import type { Profile, Team } from './lib/types';
import { cn } from './lib/utils';
import { applyTheme, themeForPreference } from './themes';
import { Avatar, HereDot } from './components/Avatar';
import { Brand } from './components/Brand';
import { NotificationCenter } from './components/NotificationCenter';
import { Wallpaper } from './components/Wallpaper';
import { SeasonalSnowfall } from './components/SeasonalSnowfall';
import { GlassTabBar } from './components/ui/glass-tab-bar';
import { Toaster, toast } from './components/ui/toast';
import { Button } from './components/ui/button';
import { canSee } from './lib/people';

// Screens not needed for the first view load when first opened, so the app opens faster.
const Setup = lazy(() => import('./screens/Setup').then((m) => ({ default: m.Setup })));
const TeamScreen = lazy(() => import('./screens/Team').then((m) => ({ default: m.TeamScreen })));
const Person = lazy(() => import('./screens/Person').then((m) => ({ default: m.Person })));
const Me = lazy(() => import('./screens/Me').then((m) => ({ default: m.Me })));
const SignIn = lazy(() => import('./screens/SignIn').then((m) => ({ default: m.SignIn })));
const Today = lazy(() => import('./screens/Today').then((m) => ({ default: m.Today })));

interface Ctx {
  me: Profile;
  team: Team | null;
  people: Profile[];
  hasBlocks: boolean;
}

/** An invite link (?join=code) is remembered until the person is signed in. */
function rememberInvite() {
  const url = new URL(window.location.href);
  const code = url.searchParams.get('join');
  if (!code) return;
  let stored = false;
  try {
    localStorage.setItem('join', code);
    stored = true;
  } catch {
    // Keep the query in the address bar and let the signed-in load consume it.
  }
  if (stored) {
    url.searchParams.delete('join');
    window.history.replaceState(null, '', url.pathname + url.search + url.hash);
  }
}

function clearRememberedInvite() {
  try {
    localStorage.removeItem('join');
  } catch {
    // The URL is cleared below as well.
  }
  const url = new URL(window.location.href);
  if (!url.searchParams.has('join')) return;
  url.searchParams.delete('join');
  window.history.replaceState(null, '', url.pathname + url.search + url.hash);
}

export function App() {
  return (
    <MotionConfig reducedMotion="user">
      <Wallpaper />
      <SeasonalSnowfall />
      <Toaster />
      <Shell />
    </MotionConfig>
  );
}

function Shell() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [ctx, setCtx] = useState<Ctx | null>(null);
  const [error, setError] = useState<string | null>(null);
  const route = useRoute();

  useEffect(() => {
    rememberInvite();
    db.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = db.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);

  // Light or dark follows the device; re-apply when it changes.
  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
    if (!mq) return;
    const on = () => applyTheme(document.documentElement.dataset.themeId ?? 'meulic');
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);

  const userId = session?.user.id;
  // Who in my team has the app open right now (a dot on their picture).
  const here = useHereNow(ctx?.team?.id ?? null, userId ?? '', ctx?.me.show_here ?? false);

  const load = useCallback(async () => {
    if (!userId) return;
    try {
      let code: string | null = null;
      let joinedTeamId: string | null = null;
      try {
        code = localStorage.getItem('join') || new URL(window.location.href).searchParams.get('join');
      } catch {
        code = new URL(window.location.href).searchParams.get('join');
      }
      if (code) {
        try {
          const result = await joinTeam(code);
          joinedTeamId = result.teamId;
          try {
            localStorage.setItem(`active-team:${userId}`, result.teamId);
          } catch {
            // The invite still selects the team for this load.
          }
          toast(result.alreadyMember ? `You're already on ${result.teamName}` : `You're now on ${result.teamName}`);
          clearRememberedInvite();
        } catch (inviteError) {
          const message = (inviteError as Error).message || '';
          if (message.toLowerCase().includes('invite not found')) {
            clearRememberedInvite();
            toast('That invite link has expired or changed. Ask for a new one.', true);
          } else {
            throw inviteError;
          }
        }
      }
      let preferredTeamId = joinedTeamId;
      if (!preferredTeamId) {
        try {
          preferredTeamId = localStorage.getItem(`active-team:${userId}`);
        } catch {
          preferredTeamId = null;
        }
      }
      const [profile, team, blocks] = await Promise.all([getProfile(userId), myTeam(preferredTeamId ?? undefined), getBlocks(userId)]);
      if (!profile) throw new Error('Your profile is missing. Sign out and in again.');
      const people = team ? await teamPeople(team.id) : [];
      const membership = people.find((p) => p.id === userId);
      const me: Profile = { ...profile, share_progress: membership?.share_progress ?? false, team_role: membership?.team_role, team_is_personal: team?.is_personal };
      if (team && preferredTeamId !== team.id) {
        try {
          localStorage.setItem(`active-team:${userId}`, team.id);
        } catch {
          // Team remains selected until the page reloads.
        }
      }
      applyTheme(themeForPreference(me.theme), me.colour);
      const contextualPeople = people.map((p) => p.id === userId ? me : { ...p, team_is_personal: team?.is_personal });
      let skipped = false;
      try {
        skipped = localStorage.getItem(`setup-done:${userId}`) === '1';
      } catch {
        skipped = false;
      }
      setCtx({ me, team, people: contextualPeople, hasBlocks: blocks.length > 0 || skipped });
      setError(null);
    } catch (e) {
      setError((e as Error).message === 'invite not found' ? 'That invite link is not right. Ask for a new one.' : (e as Error).message);
    }
  }, [userId]);

  useEffect(() => {
    setCtx(null);
    load();
  }, [load]);
  useOnReturn(load);

  if (session === undefined) return <Splash />;
  if (!session) {
    return (
      <Suspense fallback={<Splash />}>
        <SignIn />
      </Suspense>
    );
  }
  if (error)
    return (
      <div className="mx-auto flex min-h-dvh max-w-sm flex-col items-center justify-center gap-3 px-6 text-center">
        <p className="text-body">{error}</p>
        <Button variant="tint" onClick={load}>
          Try again
        </Button>
      </div>
    );
  if (!ctx) return <Splash />;

  const { me, team, people, hasBlocks } = ctx;
  if (!team || me.share_progress === null || !hasBlocks) {
    return (
      <Suspense fallback={<Splash />}>
        <Setup profile={me} team={team} hasBlocks={hasBlocks} onDone={load} />
      </Suspense>
    );
  }

  const setMe = (p: Profile) => setCtx({ ...ctx, me: p, people: people.map((x) => (x.id === p.id ? p : x)) });

  let screen: React.ReactNode;
  let key: string;
  let tab: 'today' | 'team' | 'me' = 'today';
  if (route.name === 'team') {
    tab = 'team';
    key = 'team';
    screen = <TeamScreen me={me} team={team} people={people} view={route.view} here={here} postId={route.postId} onRecapEnabledChanged={(enabled) => setCtx({ ...ctx, team: { ...team, weekly_recap_enabled: enabled } })} />;
  } else if (route.name === 'person') {
    const person = people.find((p) => p.id === route.id);
    tab = person?.id === me.id ? 'me' : 'team';
    key = `p-${route.id}`;
    screen = person ? (
      <Person me={me} person={person.id === me.id ? me : person} view={route.view} date={route.date} />
    ) : (
      <p className="mx-auto max-w-sm px-6 pt-24 text-center text-body text-ink-2">This person is not in your team.</p>
    );
  } else if (route.name === 'me') {
    tab = 'me';
    key = 'me';
    screen = <Me me={me} team={team} onProfile={setMe} openDay={route.open === 'day'} />;
  } else {
    key = `day-${route.date ?? 'today'}`;
    screen = <Today me={me} team={team} people={people} date={route.date} />;
  }

  const tabs = [
    { id: 'today', label: 'Today', icon: <SunMedium />, href: '/' },
    { id: 'team', label: 'Team', icon: <Users />, href: '/team' },
    { id: 'me', label: 'Me', icon: <UserRound />, href: '/me' },
  ];
  const onToday = route.name === 'today';
  const onBoard = route.name === 'team' && route.view === 'board';

  return (
    <div className="min-h-dvh lg:pl-[17.25rem]">
      <aside className="glass-strong fixed inset-y-3 left-3 z-30 hidden w-[15.75rem] flex-col rounded-[26px] p-4 lg:flex">
        <a href="#/" className="px-2 pt-1">
          <Brand size="md" />
        </a>
        <nav className="mt-7 space-y-0.5" aria-label="Main">
          {tabs.map((t) => (
            <a
              key={t.id}
              href={`#${t.href}`}
              aria-current={tab === t.id ? 'page' : undefined}
              className={cn('relative flex h-10 items-center gap-3 rounded-[12px] px-3 text-body font-medium transition-colors [&_svg]:size-[1.1875rem]', tab === t.id ? 'text-ink' : 'text-ink-2 hover:text-ink')}
            >
              {tab === t.id && <motion.span layoutId="side-active" className="absolute inset-0 -z-10 rounded-[12px] bg-fill" transition={{ type: 'spring', stiffness: 500, damping: 38 }} />}
              <span className={tab === t.id ? 'text-tint' : ''}>{t.icon}</span>
              {t.label}
            </a>
          ))}
        </nav>
        <p className="label-case mt-7 mb-1 px-3 text-cap font-semibold text-ink-2">{team.name}</p>
        <div className="-mx-1 space-y-0.5 overflow-y-auto px-1">
          {people.map((p) => (
            <a key={p.id} href={`#/p/${p.id}/day`} className="flex h-10 items-center gap-2.5 rounded-[12px] px-2 transition-colors hover:bg-fill/70">
              <HereDot on={p.id !== me.id && here.has(p.id)}>
                <Avatar person={p} size={28} />
              </HereDot>
              <span className="title-case min-w-0 flex-1 truncate text-sub font-medium">{p.id === me.id ? `${p.name} (you)` : p.name}</span>
              {!canSee(p, me) && <Lock className="size-3.5 text-ink-3" />}
            </a>
          ))}
        </div>
        <div className="mt-auto space-y-2 pt-4">
          {onToday && (
            <Button variant="tint" size="lg" onClick={() => window.dispatchEvent(new Event('routine:add'))}>
              <Plus /> New task
            </Button>
          )}
          {onBoard && (
            <Button variant="tint" size="lg" onClick={() => window.dispatchEvent(new Event('routine:post'))}>
              <Plus /> New line
            </Button>
          )}
          <a href="#/me" className="flex items-center gap-2.5 rounded-[14px] p-2 transition-colors hover:bg-fill/70">
            <Avatar person={me} size={34} />
            <span className="min-w-0">
              <span className="title-case block truncate text-sub font-semibold">{me.name}</span>
              <span className="block truncate text-cap text-ink-2">{me.focus || team.name}</span>
            </span>
          </a>
        </div>
      </aside>

      <NotificationCenter key={me.id} userId={me.id} />

      <AnimatePresence mode="wait" initial={false}>
        <motion.div key={key} exit={{ opacity: 0, y: -6, transition: { duration: 0.14 } }}>
          <Suspense fallback={<div className="min-h-dvh" role="status" aria-label="Loading" />}>{screen}</Suspense>
        </motion.div>
      </AnimatePresence>

      <nav className="safe-bottom pointer-events-none fixed inset-x-0 bottom-0 z-30 flex justify-center lg:hidden" aria-label="Main">
        <div className="pointer-events-auto">
          <GlassTabBar
            tabs={tabs.map(({ id, label, icon }) => ({ id, label, icon }))}
            value={tab}
            onChange={(id) => go(tabs.find((t) => t.id === id)?.href ?? '/')}
            side={
              onToday || onBoard ? (
                <button
                  type="button"
                  aria-label={onBoard ? 'New line' : 'New task'}
                  onClick={() => window.dispatchEvent(new Event(onBoard ? 'routine:post' : 'routine:add'))}
                >
                  <Plus />
                </button>
              ) : undefined
            }
          />
        </div>
      </nav>
    </div>
  );
}

function Splash() {
  return (
    <div className="grid min-h-dvh place-items-center" role="status" aria-label="Loading">
      <motion.div initial={{ opacity: 0, scale: 0.94 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.5 }}>
        <Brand size="lg" />
      </motion.div>
    </div>
  );
}
