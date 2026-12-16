import { useState } from 'react';
import { motion } from 'motion/react';
import { db } from '@/lib/api';
import { avatarUrl } from '@/lib/avatars';
import { cn } from '@/lib/utils';
import { isFestiveSeason } from '@/themes';
import { Brand } from '@/components/Brand';
import { Button } from '@/components/ui/button';
import { Input, Label } from '@/components/ui/field';

export function SignIn() {
  const [mode, setMode] = useState<'in' | 'up'>('in');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const joining = (() => {
    try {
      return !!localStorage.getItem('join');
    } catch {
      return false;
    }
  })();

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMessage(null);
    try {
      if (mode === 'up') {
        const { data, error } = await db.auth.signUp({
          email: email.trim(),
          password,
          options: { data: { name: name.trim() }, emailRedirectTo: window.location.origin + window.location.pathname },
        });
        if (error) throw error;
        if (!data.session) setMessage({ ok: true, text: 'Check your email and open the link, then sign in here.' });
      } else {
        const { error } = await db.auth.signInWithPassword({ email: email.trim(), password });
        if (error) throw error;
      }
    } catch (err) {
      const text = (err as Error).message || 'Something went wrong';
      setMessage({ ok: false, text: text === 'Invalid login credentials' ? 'Email or password is wrong.' : text });
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-[30rem] items-center px-5 pt-[calc(env(safe-area-inset-top,0px)+28px)] pb-10">
      <motion.section
        initial={{ opacity: 0, y: 14 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
        className="mx-auto w-full"
      >
        <Brand size="lg" />
        <CommunityMark />

        <div className="glass mt-6 rounded-[28px] p-5">
          <h1 className="title-case text-title font-semibold">{mode === 'in' ? 'Welcome back' : 'Create your account'}</h1>
          <p className="mt-0.5 text-sub text-ink-2">{joining ? 'Sign in to join your team.' : 'Your day, your way.'}</p>
          <form onSubmit={submit} className="mt-5 space-y-3">
            {mode === 'up' && (
              <div>
                <Label htmlFor="name">Name</Label>
                <Input id="name" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} required autoComplete="name" />
              </div>
            )}
            <div>
              <Label htmlFor="email">Email</Label>
              <Input id="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" />
            </div>
            <div>
              <Label htmlFor="password">Password</Label>
              <Input
                id="password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                minLength={8}
                autoComplete={mode === 'up' ? 'new-password' : 'current-password'}
              />
              {mode === 'up' && <p className="mt-1 px-1 text-cap text-ink-2">At least 8 characters</p>}
            </div>
            {message && (
              <p className={cn('px-1 text-sub', message.ok ? 'text-success' : 'text-danger')} role="status">
                {message.text}
              </p>
            )}
            <Button variant="tint" size="lg" type="submit" disabled={busy} className="mt-2">
              {mode === 'up' ? 'Create account' : 'Continue'}
            </Button>
          </form>
        </div>
        <p className="mt-4 text-center text-sub text-ink-2">
          {mode === 'in' ? 'New here?' : 'Have an account?'}{' '}
          <button
            type="button"
            className="font-semibold text-tint"
            onClick={() => {
              setMode(mode === 'in' ? 'up' : 'in');
              setMessage(null);
            }}
          >
            {mode === 'in' ? 'Create an account' : 'Sign in'}
          </button>
        </p>
      </motion.section>
    </main>
  );
}

/** Anonymous silhouettes hint at a community without revealing anyone's identity. */
function CommunityMark() {
  const avatars = ['student-default', 'scientist-default', 'woman-default', 'artist-default'];
  return (
    <div className="mt-7 flex items-center gap-3" aria-label="A community of people" role="img">
      <div className="flex -space-x-2.5">
        {avatars.map((avatar) => (
          <span key={avatar} className="relative grid size-10 shrink-0 place-items-center rounded-full bg-fill ring-2 ring-[var(--glass-strong)]">
            <span className="absolute inset-0 grid place-items-center overflow-hidden rounded-full">
              <img src={avatarUrl(avatar)} alt="" draggable={false} className="size-[94%] object-contain" />
            </span>
            {isFestiveSeason() && <img src="/santa-hat.svg" alt="" aria-hidden="true" className="pointer-events-none absolute -top-[7%] right-[3%] z-[1] w-[46%] drop-shadow-sm" />}
          </span>
        ))}
      </div>
      <span className="ml-1 text-sub text-ink-2">Made for people and teams</span>
    </div>
  );
}
