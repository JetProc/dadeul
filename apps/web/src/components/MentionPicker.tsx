import { MAX_AI_MENTIONS } from '@dadeul/room-protocol';
import * as Dialog from '@radix-ui/react-dialog';
import { type KeyboardEvent, useRef, useState } from 'react';
import type { Member } from '../api';
import { AiAvatar, aiName, hasAi } from './AiAvatar';
import { Avatar } from './Avatar';
import { Icon } from './Icon';
export type Target = { kind: 'person' | 'ai' | 'all'; id: string; label: string };
const ALL: Target = { kind: 'all', id: 'all', label: '모두' };
const aiNames = (m: Member) => (hasAi(m) ? [aiName(m), `${m.name}의 AI`] : []);
const termOf = (query: string) => query.trim().toLowerCase();
const showsAll = (term: string) =>
  !term || '@모두 이 방의 ai에게 묻기'.includes(term) || '모두'.includes(term);

/**
 * What Enter means for a typed name. A name typed in full wins over names that merely contain it,
 * and a person's name and an AI's name are told apart. When several targets still fit, or the one
 * that fits cannot be chosen any more, it is `unclear`: the user picks, nothing is sent.
 */
export function mentionOnEnter(
  members: Member[],
  selected: Target[],
  query: string,
): Target | 'unclear' | null {
  const term = termOf(query);
  const named: { target: Target; names: string[] }[] = members
    .flatMap((m) => [
      { target: { kind: 'person' as const, id: m.id, label: m.name }, names: [m.name] },
      ...(hasAi(m)
        ? [{ target: { kind: 'ai' as const, id: m.id, label: aiName(m) }, names: aiNames(m) }]
        : []),
    ])
    .map(({ target, names }) => ({ target, names: names.map((n) => n.toLowerCase()) }));
  const exact = named.filter(({ names }) => names.includes(term)).map((n) => n.target);
  if (term === '모두') exact.push(ALL);
  const partial = named
    .filter(({ names }) => names.some((n) => n.includes(term)))
    .map((n) => n.target);
  if ('모두'.startsWith(term)) partial.push(ALL);
  const fits = exact.length ? exact : partial;
  const [only] = fits;
  if (!only) return null;
  if (!term || fits.length > 1 || !canChoose(only, selected)) return 'unclear';
  return only;
}

const aiUsed = (selected: Target[]) =>
  selected.reduce((n, t) => n + (t.kind === 'all' ? MAX_AI_MENTIONS : t.kind === 'ai' ? 1 : 0), 0);
function canChoose(target: Target, selected: Target[]): boolean {
  if (target.kind === 'all') return aiUsed(selected) === 0;
  if (selected.some((t) => t.kind === target.kind && t.id === target.id)) return false;
  return target.kind === 'person' || aiUsed(selected) < MAX_AI_MENTIONS;
}

export function navigate(event: KeyboardEvent, root: HTMLElement | null) {
  if (!root) return;
  const buttons = Array.from(root.querySelectorAll<HTMLButtonElement>('nav button:enabled'));
  const direction = ['ArrowUp', 'ArrowLeft'].includes(event.key)
    ? -1
    : ['ArrowDown', 'ArrowRight'].includes(event.key)
      ? 1
      : 0;
  if (
    !direction ||
    ((event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) &&
      ['ArrowLeft', 'ArrowRight'].includes(event.key))
  )
    return;
  event.preventDefault();
  const index =
    document.activeElement instanceof HTMLButtonElement
      ? buttons.indexOf(document.activeElement)
      : -1;
  buttons[
    index === -1
      ? direction > 0
        ? 0
        : buttons.length - 1
      : (index + direction + buttons.length) % buttons.length
  ]?.focus();
}
export function MentionPicker({
  members,
  selected,
  choose,
  close,
  query,
  unclear = false,
}: {
  members: Member[];
  selected: Target[];
  choose: (t: Target) => void;
  close: () => void;
  query: string | null;
  /** Enter was pressed but the typed name does not settle on one target. */
  unclear?: boolean;
}) {
  const dialog = useRef<HTMLDivElement>(null);
  const [full, expand] = useState(false),
    [search, setSearch] = useState(''),
    [searchUnclear, setSearchUnclear] = useState(false);
  const drag = useRef<{ id: number; y: number; top: number; limit: number } | null>(null);
  function settle(next: boolean, motion = true) {
    const node = dialog.current;
    if (!node) return;
    const top = node.getBoundingClientRect().top;
    for (const animation of node.getAnimations?.() ?? []) animation.cancel();
    node.style.transform = '';
    node.style.height = next ? '95dvh' : '50dvh';
    drag.current = null;
    expand(next);
    if (!motion || !node.animate || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
      return;
    const delta = top - node.getBoundingClientRect().top;
    if (delta)
      node.animate([{ transform: `translateY(${delta}px)` }, { transform: 'translateY(0)' }], {
        duration: 190,
        easing: 'cubic-bezier(0.22,1,0.36,1)',
      });
  }
  const sheet = query === null;
  const term = termOf(query ?? search);
  const sorted = members
    .filter((m) => [m.name, ...aiNames(m)].some((v) => v.toLowerCase().includes(term)))
    .sort((a, b) => Number(hasAi(b)) - Number(hasAi(a)));
  const used = aiUsed(selected);
  const has = (kind: Target['kind'], id: string) =>
    selected.some((t) => t.kind === kind && t.id === id);
  const base =
    'flex min-h-12 min-w-0 items-center gap-2.5 border px-3 py-2 text-left text-sm [overflow-wrap:anywhere] disabled:opacity-50';
  const list = (
    <>
      {used >= MAX_AI_MENTIONS && (
        <p role="status" className="mb-2 text-meta text-sub-chip">
          AI는 최대 {MAX_AI_MENTIONS}개까지 선택할 수 있어요.
        </p>
      )}
      {(unclear || searchUnclear) && (
        <p role="status" className="mb-2 text-meta text-sub-chip">
          목록에서 부를 대상을 골라 주세요.
        </p>
      )}
      <nav
        onKeyDown={(e) => {
          if (!sheet) {
            navigate(e, e.currentTarget.parentElement);
            if (e.key === 'Escape') close();
          }
        }}
        aria-label="멘션 후보"
        className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto overscroll-contain pb-1"
      >
        {showsAll(term) && (
          <button
            type="button"
            className={`${base} felt-control felt-card felt-ai felt-press w-full rounded-card border-ai-line bg-ai-surface font-semibold text-brand-ink`}
            disabled={used > 0}
            onClick={() => choose(ALL)}
          >
            <AiAvatar size={28} />
            <span className="flex min-w-0 items-baseline gap-2">
              <span className="shrink-0">@모두</span>{' '}
              <span className="truncate text-footnote font-medium text-sub">
                이 방의 AI에게 묻기
              </span>
            </span>
          </button>
        )}
        {sorted.map((m) => (
          <div className="grid grid-cols-12 items-center gap-2" key={m.id}>
            <button
              type="button"
              disabled={has('person', m.id)}
              data-selected={has('person', m.id) ? 'true' : undefined}
              className={`${base} felt-control felt-press felt-pill col-span-5 rounded-full ${
                has('person', m.id)
                  ? 'border-brand bg-brand-soft text-brand-ink'
                  : 'border-line bg-surface text-ink'
              }`}
              onClick={() => choose({ kind: 'person', id: m.id, label: m.name })}
            >
              <Avatar name={m.name} photoId={m.photoId} tone={m.tone} size="sm" decorative />
              <span className="truncate font-semibold">{m.name}</span>
            </button>
            {hasAi(m) && (
              <button
                type="button"
                data-selected={has('ai', m.id) ? 'true' : undefined}
                className={`${base} felt-control felt-card felt-press felt-ai col-span-7 rounded-card ${
                  has('ai', m.id) ? 'border-brand-ink' : 'border-ai-line'
                }`}
                aria-label={aiName(m)}
                disabled={has('ai', m.id) || used >= MAX_AI_MENTIONS}
                onClick={() => choose({ kind: 'ai', id: m.id, label: aiName(m) })}
              >
                <AiAvatar profile={m.profile} size={24} />
                <span className="min-w-0 truncate font-semibold">
                  {aiName(m)}{' '}
                  {m.profile && (
                    <small className="text-meta font-normal text-sub-chip">({m.name}의 AI)</small>
                  )}
                </span>
              </button>
            )}
          </div>
        ))}
      </nav>
    </>
  );
  if (!sheet)
    return (
      <div className="felt-menu absolute inset-x-0 bottom-full z-20 flex max-h-[min(44dvh,300px)] flex-col rounded-t-2xl border border-line bg-surface p-3 shadow-soft">
        {list}
      </div>
    );
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="dialog-overlay" />
        <Dialog.Content
          aria-describedby={undefined}
          ref={dialog}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            dialog.current?.focus({ preventScroll: true });
          }}
          onCloseAutoFocus={(event) => event.preventDefault()}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) return;
            navigate(e, e.currentTarget);
            if (e.key === 'Enter' && e.target instanceof HTMLInputElement) {
              e.preventDefault();
              if (e.repeat) return;
              const match = mentionOnEnter(members, selected, search);
              if (match === 'unclear') setSearchUnclear(true);
              else if (match) choose(match);
            }
          }}
          className="mention-sheet felt-sheet fixed inset-x-0 top-auto bottom-0 z-[51] mx-auto mb-0 flex w-full max-w-[640px] flex-col rounded-t-sheet border-t border-line px-4 pt-0 pb-[max(env(safe-area-inset-bottom),16px)] text-ink outline-none"
          style={{ height: full ? '95dvh' : '50dvh' }}
        >
          <div
            className="flex shrink-0 touch-none flex-col pb-3 select-none"
            onPointerDown={(e) => {
              const node = dialog.current;
              if (!node || drag.current || e.button !== 0 || e.target instanceof HTMLButtonElement)
                return;
              const top = node.getBoundingClientRect().top;
              for (const animation of node.getAnimations?.() ?? []) animation.cancel();
              node.style.height = '95dvh';
              node.style.transform = '';
              const rect = node.getBoundingClientRect();
              const offset = Math.max(0, top - rect.top);
              drag.current = {
                id: e.pointerId,
                y: e.clientY,
                top: offset,
                limit: rect.height,
              };
              node.style.transform = `translateY(${offset}px)`;
              e.currentTarget.setPointerCapture?.(e.pointerId);
            }}
            onPointerMove={(e) => {
              const active = drag.current;
              if (!active || active.id !== e.pointerId || !dialog.current) return;
              const offset = Math.max(0, Math.min(active.limit, active.top + e.clientY - active.y));
              dialog.current.style.transform = `translateY(${offset}px)`;
            }}
            onPointerUp={(e) => {
              const active = drag.current;
              if (!active || active.id !== e.pointerId) return;
              const distance = active.y - e.clientY;
              if (!full && distance < -48) {
                drag.current = null;
                close();
                return;
              }
              settle(Math.abs(distance) > 32 ? distance > 0 : full);
            }}
            onLostPointerCapture={(e) => {
              if (drag.current?.id === e.pointerId) settle(full);
            }}
            onPointerCancel={(e) => {
              if (drag.current?.id === e.pointerId) settle(full);
            }}
          >
            <div aria-hidden="true" className="flex h-7 items-center justify-center">
              <div className="h-1 w-9 rounded-full bg-line" />
            </div>
            <div className="flex items-baseline justify-between gap-2 px-1">
              <Dialog.Title className="font-title text-[20px] leading-snug font-bold text-ink">
                멘션
              </Dialog.Title>
              {used > 0 && (
                <span className="text-meta font-medium text-sub-chip tabular-nums">
                  AI {used}/{MAX_AI_MENTIONS}
                </span>
              )}
            </div>
          </div>
          <label className="mention-search mb-3 flex min-h-12 shrink-0 items-center gap-2 rounded-full bg-fill px-3.5 has-[input:focus]:ring-1 has-[input:focus]:ring-brand">
            <span className="sr-only">사람 또는 AI 이름 검색</span>
            <Icon name="search" size={18} className="shrink-0 text-sub-chip" />
            <input
              type="search"
              className="min-h-12 w-full min-w-0 border-0 bg-transparent p-0 text-base text-ink outline-none placeholder:text-sub-chip"
              aria-label="사람 또는 AI 이름 검색"
              placeholder="이름 또는 AI 검색"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setSearchUnclear(false);
              }}
            />
          </label>
          {list}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
