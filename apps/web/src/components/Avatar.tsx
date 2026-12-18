import type { PersonTone, ServiceId } from '../api';

const toneClasses: Record<PersonTone, string> = {
  1: 'bg-person-1',
  2: 'bg-person-2',
  3: 'bg-person-3',
  4: 'bg-person-4',
};

const serviceDotClasses: Record<ServiceId, string> = {
  dots: 'bg-dots',
  duet: 'bg-duet',
};

const sizeClasses = {
  md: 'size-8 rounded-md text-meta',
  sm: 'size-6 rounded-md text-[11px]',
  xs: 'size-4 rounded-[5px] text-[8.5px]',
} as const;

export interface AvatarProps {
  name: string;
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

/** Rounded-square person avatar; AI avatars are circles (spec 034 FR-005). */
export function Avatar({
  name,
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
        borderRadius: size === 'xs' ? 5 : size === 'sm' ? 8 : 10,
      }}
      className={`felt-person-avatar relative flex flex-none items-center justify-center font-semibold text-white ${sizeClasses[size]} ${absent ? 'bg-absent' : toneClasses[tone]}`}
    >
      {name.slice(0, 1)}
      {service ? (
        <span
          data-service={service}
          className={`absolute -right-1 -bottom-1 size-3 rounded-full border-2 border-bg ${serviceDotClasses[service]}`}
        />
      ) : null}
    </span>
  );
}
