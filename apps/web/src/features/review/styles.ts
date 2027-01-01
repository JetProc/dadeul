const focus =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-ink';

export const primary = `felt-brand felt-press inline-flex min-h-12 items-center justify-center rounded-action bg-brand px-4 text-base font-semibold text-on-brand hover:bg-brand-ink disabled:opacity-50 ${focus}`;
export const secondary = `felt-control felt-press inline-flex min-h-12 items-center justify-center rounded-action border border-line bg-surface px-4 text-base font-semibold text-ink hover:bg-fill disabled:opacity-50 ${focus}`;
export const textAction = `inline-flex min-h-12 items-center rounded-action px-2 text-sm font-semibold text-brand-ink hover:bg-fill disabled:opacity-50 ${focus}`;
/** A room name that wraps instead of being cut. `.room-tag` is outside the layers, hence `!`. */
export const roomTag =
  'room-tag max-w-full rounded-[11px]! py-0.5! leading-snug! text-balance break-keep [overflow-wrap:anywhere]';
export const card = 'felt-surface flex flex-col gap-3 rounded-card border border-line p-4';
/** Buttons side by side, or stacked when enlarged labels would break in the middle. */
export const decisions = 'grid grid-cols-[repeat(auto-fit,minmax(min(100%,4.5rem),1fr))] gap-2';
