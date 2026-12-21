import { useId } from 'react';
import type { PersonTone, ServiceId } from '../api';
import { ProfilePhoto } from './ProfilePhoto';

const toneClasses: Record<PersonTone, string> = {
  1: 'bg-person-1',
  2: 'bg-person-2',
  3: 'bg-person-3',
  4: 'bg-person-4',
  5: 'bg-person-5',
  6: 'bg-person-6',
  7: 'bg-person-7',
  8: 'bg-person-8',
};

/** Colors a person can pick for their felt avatar, in picker order. */
export const personColors: { tone: PersonTone; name: string }[] = [
  { tone: 1, name: '보라' },
  { tone: 2, name: '파랑' },
  { tone: 5, name: '청록' },
  { tone: 3, name: '초록' },
  { tone: 4, name: '주황' },
  { tone: 7, name: '벽돌' },
  { tone: 6, name: '자두' },
  { tone: 8, name: '먹청' },
];

const serviceDotClasses: Record<ServiceId, string> = {
  dots: 'bg-dots',
  duet: 'bg-duet',
};

const sizeClasses = {
  profile: 'size-20 rounded-card text-2xl',
  room: 'size-12 rounded-[16px] text-lg',
  tile: 'size-[23px] rounded-[7px] text-[11px]',
  pair: 'size-7 rounded-[9px] text-meta',
  md: 'size-8 rounded-md text-meta',
  sm: 'size-6 rounded-md text-[11px]',
  xs: 'size-4 rounded-[5px] text-[8.5px]',
} as const;

export interface AvatarProps {
  name: string;
  photoId?: string;
  tone: PersonTone;
  size?: keyof typeof sizeClasses;
  /** Shows the service dot (green Dots, orange Duet) when this avatar stands for an AI. */
  service?: ServiceId;
  /** Grey out, e.g. a member who cannot make a vote option. */
  absent?: boolean;
  /** Accessible name. Defaults to `name`. */
  label?: string;
  /** Hide from assistive tech when the name is already said nearby. */
  decorative?: boolean;
}

type AvatarSize = keyof typeof sizeClasses;

/** Sizes with enough pixels for fine stitches and fuzzy felt edges. */
const detailedSizes = new Set<AvatarSize>(['profile', 'room', 'md', 'pair']);
/** Small tiles: felt grain and a few thick stitches, no edge fuzz (it would blur the shape). */
const compactSizes = new Set<AvatarSize>(['tile', 'sm']);

const HEAD_R = 11.6;
const BODY =
  'M11.5 50C11.5 38.5 20.6 32.2 32 32.2S52.5 38.5 52.5 50Q52.5 55 47.5 55H16.5Q11.5 55 11.5 50Z';
const BODY_SEAM =
  'M14.6 49.4C14.6 40.6 22.2 35.3 32 35.3S49.4 40.6 49.4 49.4Q49.4 51.9 46.9 51.9H17.1Q14.6 51.9 14.6 49.4Z';
const BODY_SEAM_COMPACT =
  'M15.6 49C15.6 41.4 22.7 36.5 32 36.5S48.4 41.4 48.4 49Q48.4 50.8 46.6 50.8H17.4Q15.6 50.8 15.6 49Z';

/** Cream felt person stitched onto the tone felt (feedback 2026-12-21). */
function FeltPerson({ size }: { size: AvatarSize }) {
  const uid = useId().replace(/:/g, '');
  const detailed = detailedSizes.has(size);
  const compact = compactSizes.has(size);
  const grain = detailed || compact;
  const fill = `url(#${uid}f)`;
  return (
    <span
      aria-hidden
      className="pointer-events-none absolute inset-0 overflow-hidden rounded-[inherit]"
    >
      <svg
        aria-hidden
        focusable="false"
        viewBox="0 0 64 64"
        className="pointer-events-none absolute inset-0 size-full"
      >
        <defs>
          <radialGradient id={`${uid}f`} cx="40%" cy="30%" r="75%">
            <stop offset="0" stopColor="#FFF6E6" />
            <stop offset="1" stopColor="#F1E0C3" />
          </radialGradient>
          <filter id={`${uid}s`} x="-20%" y="-20%" width="140%" height="150%">
            {detailed && (
              <>
                <feTurbulence type="fractalNoise" baseFrequency="1.4" numOctaves="2" seed="3" />
                <feDisplacementMap in="SourceGraphic" scale="0.9" result="fuzz" />
              </>
            )}
            <feDropShadow
              dx="0"
              dy={detailed ? 1.4 : 1}
              stdDeviation={detailed ? 1.2 : 0.8}
              floodColor="#1f140d"
              floodOpacity="0.32"
            />
          </filter>
          {grain && (
            <filter id={`${uid}n`}>
              <feTurbulence
                type="fractalNoise"
                baseFrequency={detailed ? 1.1 : 0.7}
                numOctaves="3"
                seed="9"
              />
              <feColorMatrix
                values={`0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 ${detailed ? 0.22 : 0.3} 0`}
              />
            </filter>
          )}
        </defs>
        {grain && <rect width="64" height="64" filter={`url(#${uid}n)`} />}
        <g filter={`url(#${uid}s)`}>
          <circle cx="32" cy="19.4" r={HEAD_R} fill={fill} />
          <path d={BODY} fill={fill} />
        </g>
        {grain && (
          <g
            fill="none"
            stroke={detailed ? '#B98E5C' : '#A67A4A'}
            strokeWidth={detailed ? 1.15 : 2.3}
            strokeDasharray={detailed ? '2.6 1.5' : '4.2 3.2'}
            strokeLinecap="round"
          >
            <circle cx="32" cy="19.4" r={HEAD_R - (detailed ? 2.6 : 3.4)} />
            <path d={detailed ? BODY_SEAM : BODY_SEAM_COMPACT} />
          </g>
        )}
      </svg>
    </span>
  );
}

/** Rounded-square person avatar; AI avatars are circles (spec 034 FR-005). */
export function Avatar({
  name,
  photoId,
  tone,
  size = 'md',
  service,
  absent = false,
  label,
  decorative = false,
}: AvatarProps) {
  const a11y = decorative
    ? { 'aria-hidden': true }
    : { role: 'img', 'aria-label': label ?? name, title: label ?? name };
  return (
    <span
      {...a11y}
      data-size={size}
      style={{
        borderRadius: size === 'md' ? 10 : size === 'sm' ? 8 : undefined,
      }}
      className={`felt-person-avatar relative flex flex-none items-center justify-center font-semibold text-white ${sizeClasses[size]} ${absent ? 'bg-absent' : toneClasses[tone]}`}
    >
      <FeltPerson size={size} />
      {photoId && !service && <ProfilePhoto photoId={photoId} thumbnail />}
      {photoId && absent && (
        <span aria-hidden className="absolute inset-0 rounded-[inherit] bg-absent/75" />
      )}
      {service ? (
        <span
          data-service={service}
          className={`absolute -right-1 -bottom-1 size-3 rounded-full border-2 border-bg ${serviceDotClasses[service]}`}
        />
      ) : null}
    </span>
  );
}
