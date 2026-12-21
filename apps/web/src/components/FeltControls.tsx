import {
  type ChangeEvent,
  type DetailsHTMLAttributes,
  forwardRef,
  type HTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  useId,
} from 'react';
import { Icon } from './Icon';

/** Felt text input (spec 034 US8). Keeps 16px type and 44px touch height. */
export function FeltInput({ className = '', ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      className={`felt-input min-h-12 w-full px-3 py-2 text-base text-ink placeholder:text-sub-chip ${className}`.trim()}
      {...props}
    />
  );
}

/** Felt native select with the hand-drawn chevron. */
export function FeltSelect({
  className = '',
  children,
  ...props
}: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <span className="relative block min-w-0">
      <select
        className={`felt-input min-h-12 w-full appearance-none px-3 py-2 pr-9 text-base text-ink ${className}`.trim()}
        {...props}
      >
        {children}
      </select>
      <Icon
        name="chevron-down"
        size={16}
        className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-sub-chip"
      />
    </span>
  );
}

export interface FeltCheckboxProps {
  id?: string;
  label: ReactNode;
  description?: ReactNode;
  name?: string;
  value?: string;
  checked: boolean;
  onChange: (event: ChangeEvent<HTMLInputElement>) => void;
  disabled?: boolean;
  ariaLabel?: string;
  className?: string;
}

/** Felt checkbox with a sketch-edged check mark; preserves native checkbox semantics. */
export function FeltCheckbox({
  id: givenId,
  label,
  description,
  name,
  value,
  checked,
  onChange,
  disabled,
  ariaLabel,
  className = '',
}: FeltCheckboxProps) {
  const generatedId = useId();
  const id = givenId ?? generatedId;
  return (
    <label
      htmlFor={id}
      className={`group flex min-h-12 cursor-pointer items-start gap-3 py-2 ${className}`.trim()}
    >
      <input
        id={id}
        type="checkbox"
        name={name}
        value={value}
        className="peer sr-only"
        checked={checked}
        disabled={disabled}
        onChange={onChange}
        aria-label={ariaLabel ?? (typeof label === 'string' ? label : undefined)}
      />
      <span
        aria-hidden="true"
        className="felt-check relative mt-0.5 grid size-5 shrink-0 place-items-center"
      >
        <Icon
          name="check"
          size={14}
          strokeWidth={2.6}
          className={checked ? 'opacity-100' : 'opacity-0'}
        />
      </span>
      <span className="min-w-0">
        <span className="block text-sm font-medium text-ink">{label}</span>
        {description ? (
          <span className="block text-footnote text-sub-chip">{description}</span>
        ) : null}
      </span>
    </label>
  );
}

export interface FeltRadioProps {
  label: string;
  description?: string;
  name: string;
  value: string;
  checked: boolean;
  onChange: () => void;
  disabled?: boolean;
  ariaLabel?: string;
  className?: string;
}

/** Felt radio row for scope and single-choice settings. */
export function FeltRadio({
  label,
  description,
  name,
  value,
  checked,
  onChange,
  disabled,
  ariaLabel,
  className = '',
}: FeltRadioProps) {
  const id = useId();
  return (
    <label
      htmlFor={id}
      data-selected={checked ? 'true' : undefined}
      className={`felt-radio-row flex min-h-12 cursor-pointer items-center gap-3 px-3 py-3 text-sm transition-colors ${
        checked ? 'text-brand-ink' : 'text-ink hover:bg-fill/50'
      } ${className}`.trim()}
    >
      <input
        id={id}
        type="radio"
        className="peer sr-only"
        name={name}
        value={value}
        checked={checked}
        disabled={disabled}
        onChange={onChange}
        aria-label={ariaLabel ?? label}
      />
      <span
        aria-hidden="true"
        className="felt-radio-dot relative grid size-5 shrink-0 place-items-center"
      />
      <span className="min-w-0">
        <span className={`block ${checked ? 'font-semibold' : ''}`}>{label}</span>
        {description ? (
          <span className="block text-footnote text-sub-chip">{description}</span>
        ) : null}
      </span>
    </label>
  );
}

export interface FeltSegmentProps {
  label: string;
  name: string;
  value: string;
  checked: boolean;
  onChange: () => void;
  disabled?: boolean;
}

/** Segmented-control option inside `.felt-segmented`. Radio semantics stay native. */
export function FeltSegment({ label, name, value, checked, onChange, disabled }: FeltSegmentProps) {
  const id = useId();
  return (
    <label htmlFor={id} className="min-w-0 flex-1">
      <input
        id={id}
        type="radio"
        className="peer sr-only"
        name={name}
        value={value}
        checked={checked}
        disabled={disabled}
        onChange={onChange}
        aria-label={label}
      />
      <span
        data-selected={checked ? 'true' : undefined}
        className={`felt-segment flex min-h-12 w-full items-center justify-center gap-0.5 px-1 text-center text-footnote break-keep ${
          checked ? 'font-semibold text-brand-ink' : 'font-medium text-sub-chip'
        }`}
      >
        {checked ? <Icon name="check" size={11} strokeWidth={2.4} aria-hidden="true" /> : null}
        {label}
      </span>
    </label>
  );
}

export function FeltToast({
  children,
  role = 'status',
  tone = 'neutral',
  className = '',
}: {
  children: ReactNode;
  role?: 'status' | 'alert';
  tone?: 'neutral' | 'ink' | 'alert';
  className?: string;
}) {
  return (
    <p role={role} data-tone={tone} className={`felt-toast ${className}`.trim()}>
      {children}
    </p>
  );
}

export function FeltBadge({
  children,
  tone = 'neutral',
  className = '',
}: {
  children: ReactNode;
  tone?: 'neutral' | 'brand' | 'guard' | 'fact';
  className?: string;
}) {
  return (
    <span
      data-tone={tone}
      className={`felt-chip inline-flex shrink-0 items-center rounded-chip border px-2 py-1 text-meta leading-[1.2] font-medium ${className}`.trim()}
    >
      {children}
    </span>
  );
}

export const FeltMenu = forwardRef<HTMLDivElement, HTMLAttributes<HTMLDivElement>>(
  function FeltMenu({ className = '', ...props }, ref) {
    return <div ref={ref} className={`felt-menu ${className}`.trim()} {...props} />;
  },
);

export function FeltPanel({
  className = '',
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return <div className={`felt-surface ${className}`.trim()}>{children}</div>;
}

export function FeltAccordion({
  className = '',
  children,
  ...props
}: DetailsHTMLAttributes<HTMLDetailsElement>) {
  return (
    <details className={`felt-accordion ${className}`.trim()} {...props}>
      {children}
    </details>
  );
}

export function FeltDivider({ className = '' }: { className?: string }) {
  return <hr className={`felt-divider ${className}`.trim()} />;
}

export function FeltSpinner({ className = '' }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={`spinner felt-spinner size-4 rounded-full border-2 ${className}`.trim()}
    />
  );
}

export function FeltColorSwatch({
  color,
  label,
  selected,
  onClick,
}: {
  color: string;
  label: string;
  selected: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={selected}
      onClick={onClick}
      style={{ backgroundColor: color }}
      className="felt-swatch felt-press relative grid size-11 place-items-center rounded-full"
    >
      {selected ? (
        <Icon name="check" size={16} strokeWidth={2.6} className="text-white drop-shadow" />
      ) : null}
    </button>
  );
}
