import { useQueryClient } from '@tanstack/react-query';
import { useId, useRef, useState } from 'react';
import {
  type AuditEntry,
  type ConnectionEntry,
  deleteHistory,
  type HistorySource,
  type ReviewRoom,
  reviewKeys,
  useHistoryEntries,
} from '../../api/review';
import { Chip, ChipRow } from '../../components/Chip';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { FeltSelect } from '../../components/FeltControls';
import { MetaList } from '../../components/MetaList';
import { Notice } from '../../components/Notice';
import { describeAudit, describeConnection } from './rules';
import { secondary, textAction } from './styles';

const PAGE = 20;
const when = new Intl.DateTimeFormat('ko-KR', {
  month: 'long',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
});

const DELETED_MESSAGE = '지워진 메시지예요';
/**
 * A safety refusal without a source question carries the hold's id as its message id, which reads
 * like a deleted message. The record cannot tell the two apart.
 */
const NO_SOURCE_MESSAGE = '메시지가 지워졌거나 원래 질문이 없어요';

function SeenMessages({
  messages,
  missing,
}: {
  messages: AuditEntry['messages'];
  missing: string;
}) {
  const [open, setOpen] = useState(false);
  if (messages.length === 0) return null;
  const list = (
    <ul className="flex flex-col gap-2 pb-2">
      {messages.map((m) => (
        <li
          key={m.id}
          className={`rounded-action bg-fill px-3 py-2 text-sm break-keep whitespace-pre-wrap [overflow-wrap:anywhere] ${m.deleted ? 'text-sub-chip' : 'text-ink'}`}
        >
          {m.deleted ? missing : m.text}
        </li>
      ))}
    </ul>
  );
  return (
    <details onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="min-h-12 cursor-pointer rounded-action py-3 text-sm font-semibold text-brand-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-ink">
        {open ? '메시지 접기' : '메시지 보기'}
      </summary>
      {list}
    </details>
  );
}

function AuditText({ entry }: { entry: AuditEntry }) {
  const { title, reason } = describeAudit(entry);
  return (
    <>
      <p className="text-base text-ink">{title}</p>
      <p className="text-meta text-sub-chip">
        <MetaList
          className="flex-wrap"
          items={[
            entry.answerer === 'agent' ? '연결한 AI' : '바로 답변',
            <time key="at" dateTime={entry.created_at}>
              {when.format(new Date(entry.created_at))}
            </time>,
          ]}
        />
      </p>
      {reason ? <p className="text-sm text-sub-chip">{reason}</p> : null}
      {entry.findings?.length ? (
        <ChipRow label="보호 이유" className="mt-1">
          {entry.findings.map((f) => (
            <Chip key={`${f.kind}:${f.label}`} variant="guard">
              {f.label}
            </Chip>
          ))}
        </ChipRow>
      ) : null}
      <SeenMessages
        messages={entry.messages}
        missing={entry.rule === 'ai_guard' ? NO_SOURCE_MESSAGE : DELETED_MESSAGE}
      />
    </>
  );
}

function ConnectionText({ entry, roomName }: { entry: ConnectionEntry; roomName?: string }) {
  return (
    <>
      <p className="text-base text-ink">{describeConnection(entry)}</p>
      <p className="text-meta text-sub-chip">
        <MetaList
          className="flex-wrap"
          items={[
            roomName,
            <time key="at" dateTime={entry.createdAt}>
              {when.format(new Date(entry.createdAt))}
            </time>,
          ]}
        />
      </p>
    </>
  );
}

const isAudit = (entry: AuditEntry | ConnectionEntry): entry is AuditEntry => 'messages' in entry;

type Deleting = { entry?: AuditEntry | ConnectionEntry };

function describeDelete(target: Deleting, connection: boolean, sourceName: string) {
  const held = target.entry
    ? isAudit(target.entry) && target.entry.kind === 'held'
      ? ' 아직 확인을 기다리는 메시지라면 함께 거절돼요.'
      : ''
    : connection
      ? ''
      : ' 확인을 기다리는 메시지가 있으면 함께 거절돼요.';
  const kept = connection ? ' 지금 연결은 그대로예요.' : ' 방에 남은 대화는 그대로예요.';
  return {
    title: target.entry ? '이 기록을 지울까요?' : `'${sourceName}' 기록을 모두 지울까요?`,
    description: `지운 기록은 되돌릴 수 없어요.${held}${kept}`,
  };
}

/** What the owner's AI saw and said in one room, or what happened to the AI connection. */
export function HistorySection({ owner, rooms }: { owner: string; rooms: readonly ReviewRoom[] }) {
  const [picked, setPicked] = useState<HistorySource | null>(null);
  const first: HistorySource = rooms[0] ? `room:${rooms[0].id}` : 'connection';
  // A room that was left meanwhile is no longer an option.
  const known =
    picked === 'connection' || rooms.some((r) => picked === (`room:${r.id}` as HistorySource));
  const source = picked && known ? picked : first;
  return (
    <section aria-labelledby="review-history" className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <h2 id="review-history" className="text-headline font-semibold text-ink">
          지난 기록
        </h2>
        <p className="text-sm text-sub-chip">
          내 AI가 보고 말한 것을 나만 볼 수 있어요. 30일이 지나면 지워져요.
        </p>
      </div>
      <label htmlFor="history-source" className="flex flex-col gap-1 text-sm text-sub-chip">
        볼 기록
        <FeltSelect
          id="history-source"
          className="rounded-action"
          value={source}
          onChange={(event) => setPicked(event.target.value as HistorySource)}
        >
          {rooms.map((r) => (
            <option key={r.id} value={`room:${r.id}`}>
              {r.name}
            </option>
          ))}
          <option value="connection">AI 연결</option>
        </FeltSelect>
      </label>
      <HistoryList key={source} owner={owner} source={source} rooms={rooms} />
    </section>
  );
}

function HistoryList({
  owner,
  source,
  rooms,
}: {
  owner: string;
  source: HistorySource;
  rooms: readonly ReviewRoom[];
}) {
  const client = useQueryClient();
  const query = useHistoryEntries(owner, source);
  const [limit, setLimit] = useState(PAGE);
  // N9: each "지우기" is described by its own record, so screen readers can tell them apart.
  const rowId = useId();
  const [deleting, setDeleting] = useState<Deleting | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [failed, setFailed] = useState(false);
  const status = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const connection = source === 'connection';
  const roomId = connection ? undefined : source.slice('room:'.length);
  const nameOf = (id: string | null | undefined) => rooms.find((r) => r.id === id)?.name;

  const ask = (target: Deleting, button: HTMLElement) => {
    opener.current = button;
    setMessage('');
    setFailed(false);
    setDeleting(target);
  };

  const confirm = async () => {
    if (!deleting || busy) return;
    const { entry } = deleting;
    const queryKey = reviewKeys.history(owner, source);
    setBusy(true);
    try {
      await deleteHistory(source, entry?.id);
      await client.cancelQueries({ queryKey });
      client.setQueryData<(AuditEntry | ConnectionEntry)[]>(queryKey, (list) =>
        entry ? list?.filter((e) => e.id !== entry.id) : [],
      );
      opener.current = null;
      setMessage(entry ? '기록을 지웠어요.' : '기록을 모두 지웠어요.');
      // Deleting a hold's record rejects the hold (018 A-07).
      if (roomId !== undefined)
        void client.invalidateQueries({ queryKey: reviewKeys.held(owner, roomId) });
    } catch {
      setFailed(true);
      void query.refetch();
    } finally {
      setBusy(false);
      setDeleting(null);
    }
  };

  if (!query.data)
    return query.isError ? (
      <Notice
        compact
        role="alert"
        title="기록을 불러오지 못했어요"
        body="잠시 후 다시 시도해 주세요."
        action={{ label: '다시 시도', onClick: () => void query.refetch() }}
      />
    ) : (
      <Notice compact loading title="기록을 불러오는 중이에요" />
    );

  const entries = query.data;
  const dialog = deleting
    ? describeDelete(deleting, connection, connection ? 'AI 연결' : (nameOf(roomId) ?? '이 방'))
    : null;
  return (
    <>
      <div ref={status} role="status" tabIndex={-1} className="outline-none empty:-mt-3">
        {message ? <p className="felt-toast px-4 py-3 text-sm text-ink">{message}</p> : null}
      </div>
      {failed ? (
        <p role="alert" className="text-sm text-brand-ink">
          기록을 지우지 못했어요. 잠시 후 다시 시도해 주세요.
        </p>
      ) : null}
      {entries.length === 0 ? (
        <div className="felt-surface rounded-card border border-line px-4 py-4 text-sm text-sub-chip">
          {connection ? 'AI 연결에 남은 기록이 없어요.' : '이 방에 남은 기록이 없어요.'}
        </div>
      ) : (
        <>
          <ul
            aria-label="지난 기록"
            className="felt-surface flex flex-col divide-y divide-line rounded-card border border-line px-4"
          >
            {entries.slice(0, limit).map((entry) => (
              <li key={entry.id} className="flex items-start gap-2 py-3">
                <div id={`${rowId}-${entry.id}`} className="flex min-w-0 flex-1 flex-col gap-1">
                  {isAudit(entry) ? (
                    <AuditText entry={entry} />
                  ) : (
                    <ConnectionText entry={entry} roomName={nameOf(entry.room_id)} />
                  )}
                </div>
                <button
                  type="button"
                  className={`${textAction} shrink-0`}
                  aria-describedby={`${rowId}-${entry.id}`}
                  onClick={(event) => ask({ entry }, event.currentTarget)}
                >
                  지우기
                </button>
              </li>
            ))}
          </ul>
          {entries.length > limit ? (
            <button type="button" className={secondary} onClick={() => setLimit((n) => n + PAGE)}>
              기록 더 보기
            </button>
          ) : null}
          <button
            type="button"
            className={secondary}
            onClick={(event) => ask({}, event.currentTarget)}
          >
            {connection ? 'AI 연결 기록 모두 지우기' : '이 방 기록 모두 지우기'}
          </button>
        </>
      )}
      {deleting && dialog ? (
        <ConfirmDialog
          title={dialog.title}
          description={dialog.description}
          action={busy ? '지우는 중' : '지우기'}
          busy={busy}
          destructive
          onCancel={() => setDeleting(null)}
          onConfirm={() => void confirm()}
          returnFocus={() => (opener.current ?? status.current)?.focus()}
        />
      ) : null}
    </>
  );
}
