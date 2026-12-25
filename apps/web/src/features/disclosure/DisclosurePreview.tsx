import { useEffect, useRef } from 'react';
import { type DisclosureItem, type DisclosureLevels, disclosureFields } from './fields';
import { pendingText, useDisclosurePreview } from './use-disclosure-preview';

function Tag({ children, strong = false }: { children: string; strong?: boolean }) {
  return (
    <span
      className={`inline-flex shrink-0 items-center rounded-chip border px-1.5 py-0.5 text-meta leading-[1.2] font-semibold ${
        strong ? 'border-brand bg-brand-soft text-brand-ink' : 'border-line bg-fill text-sub-chip'
      }`}
    >
      {children}
    </span>
  );
}

/** What this room would see for the chosen levels. The sentences come from the server. */
export function DisclosurePreview({
  roomId,
  saved,
  chosen,
  latest,
}: {
  roomId: string;
  saved: DisclosureLevels;
  chosen: DisclosureLevels;
  /** The item changed last, kept in view when the list scrolls. */
  latest: DisclosureItem | null;
}) {
  const preview = useDisclosurePreview(roomId);
  const list = useRef<HTMLElement>(null);
  const changed = (item: DisclosureItem) => (chosen[item] ?? 'none') !== (saved[item] ?? 'none');
  const unsaved = disclosureFields.some(([item]) => changed(item));

  // biome-ignore lint/correctness/useExhaustiveDependencies: follow every new choice of the same item
  useEffect(() => {
    const box = list.current;
    const row = latest && box?.querySelector<HTMLElement>(`[data-item="${latest}"]`);
    if (!box || !row) return;
    const top = row.offsetTop - box.offsetTop;
    if (top < box.scrollTop) box.scrollTop = top;
    else if (top + row.offsetHeight > box.scrollTop + box.clientHeight)
      box.scrollTop = top + row.offsetHeight - box.clientHeight;
  }, [latest, chosen]);

  return (
    <section
      aria-labelledby="disclosure-preview-title"
      className="disclosure-preview z-10 -mx-4 border-b border-line bg-surface px-4 py-3"
    >
      <div className="mb-2 flex min-h-6 flex-wrap items-center gap-2">
        <h2 id="disclosure-preview-title" className="text-sm font-semibold text-ink">
          {unsaved ? '저장하면 최대 이만큼 보여요' : '이 방 사람들에게 최대 이만큼 보여요'}
        </h2>
        {unsaved ? <Tag strong>저장 전</Tag> : null}
      </div>
      <p className="mb-2 text-footnote text-sub">
        실제 답에는 질문에 필요한 만큼만 쓰여서 이보다 적게 보일 수 있어요.
      </p>
      {preview.data && !preview.isError ? (
        <section
          ref={list}
          // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region must be reachable by keyboard
          tabIndex={0}
          aria-label="항목별 미리보기"
          className="disclosure-preview-list relative overflow-y-auto rounded-xl bg-ai-surface px-3 py-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-ink"
        >
          <dl aria-live="polite" className="flex flex-col gap-1.5 text-sm">
            {disclosureFields.map(([item, label]) => {
              const cell = preview.data.items[item]?.[chosen[item] ?? 'none'];
              return (
                <div key={item} data-item={item} className="flex items-start gap-2">
                  <dt className="w-[76px] shrink-0 text-sub">{label}</dt>
                  <dd className="min-w-0 flex-1 break-keep [overflow-wrap:anywhere]">
                    <span className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
                      <span className={cell?.text ? 'font-semibold text-ink' : 'text-guard-chip'}>
                        {cell?.text ?? (cell?.pending ? '아직 보이지 않아요' : '보이지 않아요')}
                      </span>
                      {cell?.text && cell.source === 'example' ? <Tag>예시</Tag> : null}
                      {changed(item) ? <Tag strong>저장 전</Tag> : null}
                    </span>
                    {cell?.pending ? (
                      <span className="block text-footnote text-sub-chip">
                        {pendingText[cell.pending]}
                      </span>
                    ) : null}
                  </dd>
                </div>
              );
            })}
          </dl>
        </section>
      ) : preview.isError ? (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-brand-ink">
          <span>미리보기를 불러오지 못했어요. 설정은 그대로 바꿀 수 있어요.</span>
          <button
            type="button"
            onClick={() => void preview.refetch()}
            className="felt-control felt-press min-h-12 rounded-action bg-surface px-4 text-sm font-semibold text-ink hover:bg-fill"
          >
            다시 시도
          </button>
        </div>
      ) : (
        <p role="status" className="text-sm text-sub-chip">
          미리보기를 불러오는 중이에요.
        </p>
      )}
    </section>
  );
}
