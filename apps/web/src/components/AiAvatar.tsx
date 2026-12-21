import type { AiProfile } from '@dadeul/room-protocol';
import type { Member } from '../api';
import { ServiceIcon, serviceIconKey } from '../features/connect/ServiceIcon';

export const colors = [
    '#B52462',
    '#EB8863',
    '#EBC151',
    '#92C690',
    '#55B8B1',
    '#73A5DF',
    '#A28ADB',
    '#EB9DB7',
  ],
  names = ['라즈베리', '살구', '꿀', '새싹', '민트', '하늘', '보라', '분홍'],
  icons = ['기본', '윙크', '놀람', '졸림', '웃음', '수줍음', '눈웃음', '호기심'];
const bubble =
  'M16 46C8 42 7 33 11 25C15 16 26 11 37 12C49 13 55 23 54 34C53 46 42 51 27 49Q21 54 15 54Q13 54 16 46Z';
const dot = (x: number, y = 31, r = 3) => <circle cx={x} cy={y} r={r} />;
const line = (d: string) => (
  <path d={d} fill="none" stroke="#361625" strokeWidth="1.8" strokeLinecap="round" />
);
const blush = (
  <g fill="#ef9e91">
    <ellipse cx="20" cy="37" rx="4" ry="2" />
    <ellipse cx="44" cy="37" rx="4" ry="2" />
  </g>
);
const eyes = (
    <>
      {dot(25)}
      {dot(39)}
    </>
  ),
  happy = line('M21 32Q25 27 29 32M35 32Q39 27 43 32');
const faces = [
  eyes,
  <>
    {dot(25)}
    {line('M35 32Q39 27 43 32')}
  </>,
  <>
    {dot(24, 30, 5)}
    {dot(40, 30, 5)}
    {dot(32, 39, 2.3)}
  </>,
  <path key="sleep" d="M20 30h9a4.5 4.5 0 0 1-9 0M35 30h9a4.5 4.5 0 0 1-9 0" />,
  <>
    {happy}
    <path d="M28 36Q32 37 36 36C36 42 28 42 28 36" />
  </>,
  <>
    {eyes}
    {blush}
  </>,
  <>
    {happy}
    {blush}
    {line('M29 37Q32 40 35 37')}
  </>,
  <>
    {dot(25, 32)}
    {dot(39, 30, 3.8)}
    {line('M35 23Q39 20 43 23')}
  </>,
];
export const aiName = (m: Member) => m.profile?.name ?? `${m.name}의 AI`;
export const hasAi = (m: Member) => m.profile !== undefined || !!m.service;

/** Neutral sketch tag that marks an AI speaker or option; never uses fact/guard colors. */
export function AiBadge({ className = '' }: { className?: string }) {
  return (
    <span
      className={`felt-chip inline-flex shrink-0 items-center rounded-chip border border-ai-line px-2 py-1 text-meta leading-none font-semibold text-ink ${className}`.trim()}
    >
      AI
    </span>
  );
}

/** Circular Moin-bubble AI avatar; people keep the rounded-square initial avatar. */
export function AiAvatar({
  profile,
  size = 36,
  service,
}: {
  profile?: Pick<AiProfile, 'face' | 'color'> | null | undefined;
  size?: number;
  /** Provider id or display name ("Claude"); adds that service's app icon at the corner. */
  service?: string | undefined;
}) {
  const bg = profile ? colors[profile.color] : '#EDE3D0';
  const face = profile?.face ?? 0;
  const portrait = (
    <svg
      aria-hidden="true"
      className="shrink-0 rounded-full border border-ai-line"
      width={size}
      height={size}
      viewBox="0 0 64 64"
    >
      <circle cx="32" cy="32" r="32" fill={bg} />
      <path fill="#FFF5E7" stroke="#361625" strokeWidth="2" strokeLinejoin="round" d={bubble} />
      <g fill="#361625">{faces[face] ?? faces[0]}</g>
    </svg>
  );
  if (!service || !serviceIconKey(service)) return portrait;
  return (
    <span className="relative inline-flex shrink-0" data-ai-service={serviceIconKey(service)}>
      {portrait}
      <span className="absolute -right-1 -bottom-1 rounded-[5px] ring-2 ring-bg">
        <ServiceIcon service={service} size={Math.max(14, Math.round(size * 0.44))} />
      </span>
    </span>
  );
}
