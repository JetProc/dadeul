import type { ReactNode } from 'react';

/**
 * Chip kinds from mockup v4 (docs/ui/flow-v4.html):
 * - `fact` (blue): the AI checked its owner's real context, e.g. "캘린더 확인함".
 * - `guard` (green): the server hid or protected information, e.g. "예산 금액은 비공개".
 * - `mute` (grey): a neutral note, e.g. "즉시 응답".
 */
export type ChipVariant = 'fact' | 'guard' | 'mute';

// guard and mute keep their shared color tokens, re-pointed on the chip itself to the
// slightly darker chip shades so the text reaches 4.5:1 (see index.css).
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
      className={`whitespace-nowrap rounded-[5px] px-[7px] py-0.5 text-[10.5px] font-medium ${variantClasses[variant]}`}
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
