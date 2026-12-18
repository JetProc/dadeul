import { MAX_AI_MENTIONS } from '@dadeul/room-protocol';
import { type KeyboardEvent, useEffect, useRef, useState } from 'react';
import type { Member } from '../api';
import { AiAvatar, aiName, hasAi } from './AiAvatar';
import { Avatar } from './Avatar';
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
}: {
  members: Member[];
  selected: Target[];
  choose: (t: Target) => void;
  close: () => void;
  query: string | null;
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
    if (!motion || !node.animate || window.matchMedia('(prefers-reduced-motion: reduce)').matches)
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
  const style =
    'flex min-h-11 min-w-0 items-center gap-2 border px-2 text-left text-sm [overflow-wrap:anywhere] disabled:opacity-50';
  const list = (
    <>
      {used >= MAX_AI_MENTIONS && (
        <p role="status" className="mb-2 text-meta text-sub">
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
        className="min-h-0 overflow-y-auto overscroll-contain"
      >
        {(!term || '@모두 · 이 방의 ai에게 묻기'.includes(term) || '모두'.includes(term)) && (
          <button
            type="button"
            className={`${style} w-full rounded-2xl border-ai-line bg-ai-surface font-semibold text-brand-ink`}
            disabled={used > 0}
            onClick={() => choose({ kind: 'all', id: 'all', label: '모두' })}
          >
            <AiAvatar size={28} />
            @모두 · 이 방의 AI에게 묻기
          </button>
        )}
        {sorted.map((m) => (
          <div className="mt-2 grid grid-cols-[37%_1fr] gap-2" key={m.id}>
            <button
              type="button"
              disabled={has('person', m.id)}
              className={`${style} rounded-full border-line bg-surface`}
              onClick={() => choose({ kind: 'person', id: m.id, label: m.name })}
            >
              <Avatar name={m.name} tone={m.tone} decorative />
              {m.name}
            </button>
            {hasAi(m) && (
              <button
                type="button"
                className={`${style} rounded-2xl border-ai-line bg-ai-surface`}
                disabled={has('ai', m.id) || used >= MAX_AI_MENTIONS}
                onClick={() => choose({ kind: 'ai', id: m.id, label: aiName(m) })}
              >
                <AiAvatar profile={m.profile} size={30} />
                <span>
                  {aiName(m)}{' '}
                  {m.profile && <small className="text-meta text-sub">({m.name}의 AI)</small>}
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
      <div className="absolute inset-x-0 bottom-full z-20 flex max-h-[min(35dvh,220px)] flex-col rounded-t-2xl border border-line bg-surface p-4 shadow-soft">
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
      className="mention-sheet fixed inset-x-0 top-auto bottom-0 mx-auto mb-0 w-full max-w-[640px] rounded-t-3xl bg-surface px-4 pb-[max(env(safe-area-inset-bottom),16px)] text-ink backdrop:bg-black/30 open:flex open:flex-col"
      style={{ height: full ? '95dvh' : '50dvh' }}
    >
      <div
        className="relative flex min-h-12 shrink-0 touch-none before:absolute before:inset-x-0 before:-top-3 before:h-3 items-center justify-between"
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
        <strong>멘션</strong>
        <button
          type="button"
          className="min-h-11 px-3 text-sm"
          onClick={(e) => settle(!full, e.detail !== 0)}
        >
          {full ? '절반 보기' : '전체 보기'}
        </button>
        <button type="button" className="min-h-11 min-w-11 px-3 text-sm" onClick={close}>
          닫기
        </button>
      </div>
      <input
        className="mb-3 min-h-11 rounded-xl bg-fill px-3 text-base placeholder:text-sub"
        aria-label="사람 또는 AI 이름 검색"
        placeholder="사람 또는 AI 이름 검색"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />
      {list}
    </dialog>
  );
}
