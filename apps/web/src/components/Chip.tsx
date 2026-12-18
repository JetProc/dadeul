import type { ReactNode } from 'react';

/**
 * Chip kinds:
 * - `fact` (blue): the AI checked its owner's real context, e.g. "캘린더 확인함".
 * - `guard` (green): the server hid or protected information, e.g. "예산 금액은 비공개".
 * - `mute` (grey): a neutral note, e.g. "즉시 응답".
 */
export type ChipVariant = 'fact' | 'guard' | 'mute';

const variantClasses: Record<ChipVariant, string> = {
  fact: 'bg-fact-soft text-fact',
  guard: 'bg-guard-soft text-guard [--color-guard:var(--color-guard-chip)]',
  mute: 'bg-fill text-sub [--color-sub:var(--color-sub-chip)]',
};

export interface ChipProps {
  variant?: ChipVariant;
  children: ReactNode;
}

export function Chip({ variant = 'fact', children }: ChipProps) {
  return (
    <span
      data-variant={variant}
      className={`felt-chip whitespace-nowrap rounded-chip border px-2 py-1 text-meta leading-[1.2] font-medium ${variantClasses[variant]}`}
    >
      {children}
    </span>
  );
}

export interface ChipRowProps {
  children: ReactNode;
  /** Accessible name for the group, e.g. "근거". */
  label?: string;
  className?: string;
}

/** Wraps chips under a message, with a 4px gap. */
export function ChipRow({ children, label, className = '' }: ChipRowProps) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset is for form controls; this is a plain labelled group.
    <div role="group" aria-label={label} className={`flex flex-wrap gap-1 ${className}`.trim()}>
      {children}
    </div>
  );
}
