import type { ReactNode } from 'react';
import { useEffect, useRef } from 'react';
import { ApiError } from '../../api/http';
import { memoryTopics } from '../memory/topics';
import { type DisclosureItem, disclosureField, isDisclosureItem, levelLabel } from './fields';
import type {
  OwnerContextValues,
  OwnerContextView,
  useConfirmOwnerContext,
  useOwnerContext,
} from './use-owner-context';

const RECONNECT = 'AI를 다시 연결하면 확인할 수 있어요.';
const button =
  'felt-control felt-press inline-flex min-h-12 items-center justify-center rounded-action bg-surface px-4 text-sm font-semibold text-ink hover:bg-fill disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-ink';

const day = new Intl.DateTimeFormat('ko-KR', { month: 'long', day: 'numeric', weekday: 'short' });
const clock = new Intl.DateTimeFormat('ko-KR', { hour: 'numeric', minute: '2-digit' });
const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];

function range(start: string, end: string): string {
  const from = new Date(start);
  const to = new Date(end);
  const sameDay = from.toDateString() === to.toDateString();
  return `${day.format(from)} ${clock.format(from)}부터 ${sameDay ? '' : `${day.format(to)} `}${clock.format(to)}까지`;
}

/** Every value the AI receives, one line each, in the order the server fills them. */
function valueLines({ card, memories }: OwnerContextValues): [string, string[]][] {
  const { food, time, location, budget, tastes, routines, remember } = card;
  const lines: [DisclosureItem, string[]][] = [
    [
      'food',
      [
        ...(food?.avoid ?? []).map((text) => `피하는 음식: ${text}`),
        ...(food?.like ?? []).map((text) => `좋아하는 음식: ${text}`),
      ],
    ],
    [
      'time',
      [
        ...(time?.available ?? []).map(
          ({ start, end, status }) =>
            `${status === 'tentative' ? '아마 가능' : '가능'}: ${range(start, end)}`,
        ),
        ...(time?.busy ?? []).map(
          ({ start, end, title }) =>
            `바쁨: ${range(start, end)}${title === undefined ? '' : `, ${title}`}`,
        ),
      ],
    ],
    ['location', location ? [location.station] : []],
    ['budget', budget ? [`한 사람에 ${budget.per_person_max.toLocaleString('ko-KR')}원까지`] : []],
    [
      'tastes',
      [
        ...(tastes?.like ?? []).map((text) => `좋아하는 것: ${text}`),
        ...(tastes?.dislike ?? []).map((text) => `피하는 것: ${text}`),
      ],
    ],
    [
      'routines',
      (routines ?? []).map(
        ({ days, start, end }) =>
          `${days?.length ? `${days.map((index) => WEEKDAYS[index]).join(', ')} ` : ''}${start}부터 ${end}까지`,
      ),
    ],
    ['remember', (remember ?? []).map(({ text, due }) => (due ? `${text} (${due})` : text))],
  ];
  return [
    ...lines.map(([item, values]): [string, string[]] => [disclosureField(item).label, values]),
    [
      '공유한 기억',
      memories.map(({ topic, text }) => {
        const name = memoryTopics[topic];
        return name ? `${name}: ${text}` : text;
      }),
    ],
  ].filter((line): line is [string, string[]] => (line[1]?.length ?? 0) > 0);
}

const itemName = (item: string) =>
  isDisclosureItem(item) ? disclosureField(item).label : '공유한 기억';

/**
 * What the owner's own AI reads in this room, exactly as the server gives it (spec 041 FR-021).
 * Draws nothing until one read has succeeded: before that, a failed read cannot be told apart
 * from a server that has the feature switched off.
 */
export function OwnerContextPreview({
  query,
  confirm,
  readOnly,
}: {
  query: ReturnType<typeof useOwnerContext>;
  confirm: ReturnType<typeof useConfirmOwnerContext>;
  readOnly: boolean;
}) {
  if (!query.data) return null;
  if (query.isError)
    return (
      <Frame>
        <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-brand-ink">
          <span>불러오지 못했어요.</span>
          <button type="button" className={button} onClick={() => void query.refetch()}>
            다시 시도
          </button>
        </div>
      </Frame>
    );
  return <Loaded view={query.data} confirm={confirm} readOnly={readOnly} />;
}

function Frame({ children }: { children: ReactNode }) {
  return (
    <section
      aria-labelledby="owner-context-title"
      className="felt-surface mx-4 mt-3 flex flex-col gap-3 rounded-card border border-line p-4 break-keep [overflow-wrap:anywhere]"
    >
      <h2 id="owner-context-title" className="text-sm font-semibold text-ink">
        내 AI가 이 방에서 읽는 내용
      </h2>
      {children}
    </section>
  );
}

function Loaded({
  view: { allowed, context, excluded, unconfirmed },
  confirm,
  readOnly,
}: {
  view: OwnerContextView;
  confirm: ReturnType<typeof useConfirmOwnerContext>;
  readOnly: boolean;
}) {
  const status = useRef<HTMLParagraphElement>(null);
  const values = valueLines(context);

  // The pressed button is gone once its item is confirmed.
  useEffect(() => {
    if (confirm.isSuccess) status.current?.focus();
  }, [confirm.isSuccess]);

  return (
    <Frame>
      <div className="-mt-2 flex flex-col gap-1 text-footnote text-sub">
        <p>저장된 설정 기준이에요. 내가 연결한 AI만 읽어요.</p>
        {allowed ? null : (
          <p className="font-semibold text-ink">이 방에서 내 AI를 허용하면 읽을 수 있어요.</p>
        )}
      </div>
      {values.length > 0 ? (
        <section
          // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region must be reachable by keyboard
          tabIndex={0}
          aria-label="내 AI가 읽는 값"
          className="max-h-72 overflow-y-auto rounded-xl bg-ai-surface px-3 py-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-ink"
        >
          <dl className="flex flex-col gap-2 text-sm">
            {values.map(([label, lines]) => (
              <div key={label} className="flex items-start gap-2">
                <dt className="w-[76px] shrink-0 text-sub">{label}</dt>
                <dd className="min-w-0 flex-1 text-ink">
                  <ul className="flex flex-col gap-0.5">
                    {lines.map((line, index) => (
                      // biome-ignore lint/suspicious/noArrayIndexKey: a fixed list that may repeat a value
                      <li key={index}>{line}</li>
                    ))}
                  </ul>
                </dd>
              </div>
            ))}
          </dl>
        </section>
      ) : (
        <p className="rounded-xl bg-ai-surface px-3 py-2 text-sm text-sub-chip">
          지금은 읽을 내용이 없어요.
        </p>
      )}
      {context.truncated ? (
        <p className="text-footnote text-sub">내용이 많아 일부만 읽어요.</p>
      ) : null}
      {excluded.length > 0 ? (
        <div className="rounded-xl bg-guard-soft px-3 py-2 text-footnote text-guard-chip">
          <p>링크, 연락처, 주소나 지시처럼 보이는 내용이 있어 보내지 않아요.</p>
          <p className="font-semibold">
            {excluded.map(({ item, count }) => `${itemName(item)} ${count}개`).join(', ')}
          </p>
        </div>
      ) : null}
      {unconfirmed.length > 0 ? (
        <section
          aria-labelledby="owner-context-confirm-title"
          className="flex flex-col gap-2 border-t border-line pt-3"
        >
          <h3 id="owner-context-confirm-title" className="text-base font-semibold text-ink">
            내 AI도 읽게 할까요?
          </h3>
          <p className="text-footnote text-sub">
            이 항목은 처음부터 이 방에 공개로 정해져 있었어요. 확인하기 전에는 내 AI가 읽지 않아요.
          </p>
          <ul className="flex flex-col gap-2">
            {unconfirmed.map((entry) => {
              const label = `${disclosureField(entry.item).label}: ${levelLabel(entry.item, entry.level)}`;
              return (
                <li
                  key={entry.item}
                  className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1"
                >
                  <span id={`owner-context-${entry.item}`} className="text-sm text-ink">
                    {label}
                  </span>
                  <button
                    type="button"
                    className={button}
                    aria-describedby={`owner-context-${entry.item}`}
                    disabled={readOnly || confirm.isPending}
                    onClick={() => confirm.mutate(entry)}
                  >
                    내 AI가 읽게 하기
                  </button>
                </li>
              );
            })}
          </ul>
          {readOnly ? <p className="text-footnote text-sub">{RECONNECT}</p> : null}
        </section>
      ) : null}
      {confirm.isSuccess ? (
        <p ref={status} role="status" tabIndex={-1} className="felt-toast outline-none">
          {allowed
            ? '이제 내 AI가 이 방에서 읽을 수 있어요.'
            : '저장했어요. 이 방에서 내 AI를 허용하면 읽을 수 있어요.'}
        </p>
      ) : null}
      {confirm.isError ? (
        <p role="alert" className="text-sm text-brand-ink">
          {confirmFailure(confirm.error)}
        </p>
      ) : null}
    </Frame>
  );
}

function confirmFailure(error: unknown): string {
  if (error instanceof ApiError && error.status === 409)
    return '공개 설정이 바뀌었어요. 다시 확인해 주세요.';
  const body = error instanceof ApiError ? error.body : undefined;
  if (
    typeof body === 'object' &&
    body !== null &&
    'error' in body &&
    body.error === 'ai_connection_required'
  )
    return RECONNECT;
  return '저장하지 못했어요. 다시 시도해 주세요.';
}
