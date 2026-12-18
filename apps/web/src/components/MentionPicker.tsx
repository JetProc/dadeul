import { MAX_AI_MENTIONS } from '@dadeul/room-protocol';
import { type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import type { Member } from '../api';
import { AiAvatar, AiBadge, aiName, hasAi } from './AiAvatar';
import { Avatar } from './Avatar';
import { Icon } from './Icon';
export type Target = { kind: 'person' | 'ai' | 'all'; id: string; label: string };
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
    (event.target instanceof HTMLInputElement && ['ArrowLeft', 'ArrowRight'].includes(event.key))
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
  footer,
}: {
  members: Member[];
  selected: Target[];
  choose: (t: Target) => void;
  close: () => void;
  query: string | null;
  footer?: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [full, expand] = useState(false),
    [search, setSearch] = useState('');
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
  useEffect(() => {
    const node = dialog.current;
    if (!sheet || !node) return;
    node.showModal();
    node.querySelector<HTMLButtonElement>('button')?.focus();
    return () => node.close();
  }, [sheet]);
  const term = (query ?? search).trim().toLowerCase();
  const sorted = members
    .filter((m) =>
      [m.name, ...(hasAi(m) ? [aiName(m), `${m.name}의 AI`] : [])].some((v) =>
        v.toLowerCase().includes(term),
      ),
    )
    .sort((a, b) => Number(hasAi(b)) - Number(hasAi(a)));
  const used = selected.reduce(
    (n, t) => n + (t.kind === 'all' ? MAX_AI_MENTIONS : t.kind === 'ai' ? 1 : 0),
    0,
  );
  const has = (kind: Target['kind'], id: string) =>
    selected.some((t) => t.kind === kind && t.id === id);
  const base =
    'flex min-h-11 min-w-0 items-center gap-2 border px-3 py-2 text-left text-sm [overflow-wrap:anywhere] disabled:opacity-50';
  const list = (
    <>
      {used >= MAX_AI_MENTIONS && (
        <p role="status" className="mb-2 text-meta text-sub-chip">
          AI는 최대 {MAX_AI_MENTIONS}개까지 선택할 수 있어요.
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
        className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto overscroll-contain pb-1"
      >
        {(!term || '@모두 · 이 방의 ai에게 묻기'.includes(term) || '모두'.includes(term)) && (
          <button
            type="button"
            className={`${base} felt-control felt-card felt-ai felt-press w-full justify-between rounded-card border-ai-line bg-ai-surface font-semibold text-brand-ink`}
            disabled={used > 0}
            onClick={() => choose({ kind: 'all', id: 'all', label: '모두' })}
          >
            <AiAvatar size={28} />
            <span>@모두 · 이 방의 AI에게 묻기</span>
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
              <Avatar name={m.name} tone={m.tone} size="sm" decorative />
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
                <AiBadge />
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
      <div className="felt-menu absolute inset-x-0 bottom-full z-20 flex max-h-[min(35dvh,220px)] flex-col rounded-t-2xl border border-ai-line bg-surface p-4 shadow-soft">
        {list}
      </div>
    );
  return (
    <dialog
      aria-label="멘션"
      ref={dialog}
      onCancel={close}
      onKeyDown={(e) => {
        navigate(e, e.currentTarget);
        if (e.key === 'Enter' && e.target instanceof HTMLInputElement) {
          e.preventDefault();
          e.currentTarget.querySelector<HTMLButtonElement>('nav button:enabled')?.click();
        }
      }}
      className="mention-sheet felt-sheet fixed inset-x-0 top-auto bottom-0 mx-auto mb-0 w-full max-w-[640px] rounded-t-sheet border-t border-ai-line px-4 pt-1 pb-[max(env(safe-area-inset-bottom),16px)] text-ink open:flex open:flex-col"
      style={{ height: full ? '95dvh' : '50dvh' }}
    >
      <div
        className="relative flex min-h-12 shrink-0 touch-none items-center justify-between gap-2 pt-3 pb-2"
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
            limit: (rect.height * 45) / 95,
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
          settle(Math.abs(distance) > 32 ? distance > 0 : full);
        }}
        onLostPointerCapture={(e) => {
          if (drag.current?.id === e.pointerId) settle(full);
        }}
        onPointerCancel={(e) => {
          if (drag.current?.id === e.pointerId) settle(full);
        }}
      >
        <div
          aria-hidden="true"
          className="absolute inset-x-0 top-0 flex h-5 items-center justify-center"
        >
          <div className="h-1 w-9 rounded-full bg-absent" />
        </div>
        <h2 className="font-title text-title font-bold text-ink">멘션</h2>
        <span className="mr-auto text-meta text-sub-chip tabular-nums">
          AI {used}/{MAX_AI_MENTIONS} 선택
        </span>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            className="felt-control felt-press min-h-11 rounded-full px-2 text-meta font-semibold text-brand-ink"
            onClick={(e) => settle(!full, e.detail !== 0)}
          >
            {full ? '절반 보기' : '전체 보기'}
          </button>
          <button
            type="button"
            className="felt-control felt-press min-h-11 min-w-11 rounded-full px-2 text-meta font-semibold text-sub-chip"
            onClick={close}
          >
            닫기
          </button>
        </div>
      </div>
      <label className="felt-input mb-2 flex min-h-11 items-center gap-2 rounded-input border border-ai-line px-3 focus-within:ring-2 focus-within:ring-brand-ink">
        <span className="sr-only">사람 또는 AI 이름 검색</span>
        <Icon name="search" size={18} className="text-sub-chip" />
        <input
          type="search"
          className="min-h-11 w-full min-w-0 border-0 bg-transparent p-0 text-base text-ink outline-none placeholder:text-sub-chip"
          aria-label="사람 또는 AI 이름 검색"
          placeholder="사람 또는 AI 이름 검색"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </label>
      {list}
      {footer}
    </dialog>
  );
}
