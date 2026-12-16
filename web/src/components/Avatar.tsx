import { useEffect, useState, type ReactNode } from 'react';
import { motion } from 'motion/react';
import { db } from '@/lib/api';
import { avatarKey, avatarUrl, photoObjectPath } from '@/lib/avatars';
import { cn, rem } from '@/lib/utils';
import { isFestiveSeason } from '@/themes';

type Person = { name: string; colour: string; photo_url?: string | null; avatar?: string | null };

const photoDownloads = new Map<string, Promise<string | null>>();

function loadPrivatePhoto(path: string): Promise<string | null> {
  const existing = photoDownloads.get(path);
  if (existing) return existing;

  const pending = db.storage.from('avatars').download(path).then(({ data, error }) => {
    if (error || !data) {
      photoDownloads.delete(path);
      return null;
    }
    return URL.createObjectURL(data);
  }).catch(() => {
    photoDownloads.delete(path);
    return null;
  });
  photoDownloads.set(path, pending);
  return pending;
}

/** A photo, or the person's 3D avatar on a soft wash of their colour. */
export function Avatar({ person, size = 40, className }: { person: Person; size?: number; className?: string }) {
  const path = photoObjectPath(person.photo_url);
  const [photo, setPhoto] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    setPhoto(null);
    if (!path) return () => { alive = false; };
    loadPrivatePhoto(path).then((url) => {
      if (alive) setPhoto(url);
    });
    return () => { alive = false; };
  }, [path]);

  const [failed, setFailed] = useState<string | null>(null);
  const fallback = avatarUrl(avatarKey(person));
  const isPhoto = !!photo && failed !== photo;
  const url = isPhoto ? photo : fallback;
  const broken = failed === url;
  return (
    <span
      className={cn('relative inline-grid shrink-0 place-items-center rounded-full', className)}
      style={{
        width: rem(size),
        height: rem(size),
        background: isPhoto && !broken ? 'var(--fill)' : `color-mix(in srgb, ${person.colour} 24%, var(--glass-strong))`,
      }}
    >
      <span className="absolute inset-0 grid place-items-center overflow-hidden rounded-full">
        {broken ? (
          <span className="font-semibold text-ink" style={{ fontSize: rem(size * 0.4) }}>
            {(person.name.trim()[0] ?? '?').toUpperCase()}
          </span>
        ) : (
          <>
            {isPhoto && <img src={fallback} alt="" draggable={false} className="size-[86%] translate-y-[7%] object-contain" />}
            <img
              src={url}
              alt=""
              draggable={false}
              loading="lazy"
              decoding="async"
              onError={() => setFailed(url)}
              className={isPhoto ? 'absolute inset-0 size-full object-cover' : 'size-[86%] translate-y-[7%] object-contain'}
            />
          </>
        )}
      </span>
      {isFestiveSeason() && <img src="/santa-hat.svg" alt="" aria-hidden="true" className="pointer-events-none absolute -top-[7%] right-[3%] z-[1] w-[46%] drop-shadow-sm" />}
    </span>
  );
}

/** Overlapping circles of the team (after Magic UI's Avatar Circles, MIT). */
export function AvatarCircles({ people, max = 5, size = 38 }: { people: Person[]; max?: number; size?: number }) {
  const shown = people.slice(0, max);
  const extra = people.length - shown.length;
  return (
    <div className="flex -space-x-2.5">
      {shown.map((p, i) => (
        <motion.span
          key={`${p.name}-${i}`}
          initial={{ opacity: 0, y: 8, scale: 0.9 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ delay: 0.08 + i * 0.06, type: 'spring', stiffness: 380, damping: 26 }}
          className="rounded-full ring-[2.5px] ring-[var(--glass-strong)]"
        >
          <Avatar person={p} size={size} />
        </motion.span>
      ))}
      {extra > 0 && (
        <span
          className="grid place-items-center rounded-full bg-fill text-cap font-semibold text-ink-2 ring-[2.5px] ring-[var(--glass-strong)]"
          style={{ width: rem(size), height: rem(size) }}
        >
          +{extra}
        </span>
      )}
    </div>
  );
}

/** A small green dot on a picture: this person has the app open right now. */
export function HereDot({ on, children, size = 'sm' }: { on: boolean; children: ReactNode; size?: 'sm' | 'md' }) {
  return (
    <span className="relative inline-flex shrink-0">
      {children}
      {on && (
        <motion.span
          initial={{ scale: 0 }}
          animate={{ scale: 1 }}
          transition={{ type: 'spring', stiffness: 520, damping: 26 }}
          aria-label="Here now"
          role="img"
          className={cn(
            'absolute right-0 bottom-0 rounded-full bg-success ring-2 ring-[var(--glass-strong)]',
            size === 'md' ? 'size-3.5' : 'size-2.5',
          )}
        />
      )}
    </span>
  );
}
