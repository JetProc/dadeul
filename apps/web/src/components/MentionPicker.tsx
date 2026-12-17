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
  const start = useRef(0);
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
    'flex min-h-11 min-w-0 items-center gap-1 rounded-full border border-line px-2 text-left text-sm [overflow-wrap:anywhere] disabled:opacity-45';
  const list = (
    <>
      {used >= MAX_AI_MENTIONS && (
        <p role="status" className="mb-2 text-xs text-sub">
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
        {(!term || '방 전체 ai에게 묻기'.includes(term)) && (
          <button
            type="button"
            className={`${style} w-full bg-fill font-semibold text-brand`}
            disabled={used > 0 || !members.some(hasAi)}
            onClick={() => choose({ kind: 'all', id: 'all', label: '방 전체 AI' })}
          >
            <AiAvatar size={28} />방 전체 AI에게 묻기
          </button>
        )}
        {sorted.map((m) => (
          <div className="mt-2 grid grid-cols-[37%_1fr] gap-2" key={m.id}>
            <button
              type="button"
              disabled={has('person', m.id)}
              className={style}
              onClick={() => choose({ kind: 'person', id: m.id, label: m.name })}
            >
              <Avatar name={m.name} tone={m.tone} decorative />
              {m.name}
            </button>
            {hasAi(m) && (
              <button
                type="button"
                className={style}
                disabled={has('ai', m.id) || used >= MAX_AI_MENTIONS}
                onClick={() => choose({ kind: 'ai', id: m.id, label: aiName(m) })}
              >
                <AiAvatar profile={m.profile} size={30} />
                <span>
                  {aiName(m)} {m.profile && <small className="text-sub">({m.name}의 AI)</small>}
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
      <div className="absolute inset-x-0 bottom-full z-20 flex max-h-[min(35dvh,220px)] flex-col rounded-t-2xl border border-line bg-surface p-3 shadow-md">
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
      className="mention-sheet fixed inset-x-0 top-auto bottom-0 mx-auto mb-0 w-full max-w-[640px] rounded-t-3xl bg-surface px-4 pb-[max(env(safe-area-inset-bottom),16px)] text-ink backdrop:bg-black/30 open:flex open:flex-col motion-safe:transition-[height]"
      style={{ height: full ? '95dvh' : '50dvh' }}
    >
      <div
        className="flex min-h-12 touch-none items-center justify-between"
        onPointerDown={(e) => {
          start.current = e.clientY;
          if (!(e.target instanceof HTMLButtonElement))
            e.currentTarget.setPointerCapture?.(e.pointerId);
        }}
        onPointerUp={(e) => {
          if (start.current - e.clientY > 32) expand(true);
          if (e.clientY - start.current > 32) expand(false);
        }}
      >
        <strong>멘션</strong>
        <button type="button" className="min-h-11 px-3" onClick={() => expand(!full)}>
          {full ? '절반 보기' : '전체 보기'}
        </button>
        <button type="button" className="min-h-11 px-2" onClick={close}>
          닫기
        </button>
      </div>
      <input
        className="mb-3 min-h-11 rounded-xl bg-fill px-3 text-base"
        aria-label="사람 또는 AI 이름 검색"
        placeholder="사람 또는 AI 이름 검색"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />
      {list}
    </dialog>
  );
}
