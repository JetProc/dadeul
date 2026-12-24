import { type ApprovalView, MESSAGE_MAX_LENGTH } from '@dadeul/room-protocol';
import { useQueryClient } from '@tanstack/react-query';
import { type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router';
import { ApiError } from '../../api/http';
import {
  decideApproval,
  decideHeld,
  fetchApprovals,
  fetchHeld,
  type HeldDecision,
  type HeldMessage,
  reviewKeys,
} from '../../api/review';
import { errorBody } from '../../api/room-api';
import { Chip, ChipRow } from '../../components/Chip';
import { fromState } from '../../lib/navigation';
import { useRoomAiGate } from '../gate/use-room-ai-gate';
import {
  approvalKind,
  approvalRefusal,
  HIDDEN_ROOM_TEXT,
  heldRefusal,
  heldResult,
  mayNeedDisclosure,
  REFUSED_APPROVAL_TEXT,
  REVIEW_PATH,
  refusedApproval,
} from './rules';
import { card, primary, secondary, textAction } from './styles';

const clock = new Intl.DateTimeFormat('ko-KR', { hour: 'numeric', minute: '2-digit' });
const DISCONNECTED = 'AI 연결이 끊겨 처리하지 못했어요. 다시 연결한 뒤 시도해 주세요.';
const UNKNOWN_OPEN = '처리 결과를 확인하지 못했어요. 아직 목록에 있으니 다시 시도해 주세요.';
const UNKNOWN_GONE = '처리 결과를 확인하지 못했어요. 대화방에서 확인해 주세요.';
const UNKNOWN = '처리 결과를 확인하지 못했어요. 새로 불러온 뒤 다시 확인해 주세요.';

const isGateError = (error: unknown) =>
  error instanceof ApiError &&
  error.status === 403 &&
  errorBody(error).error === 'ai_connection_required';

/** The server answered that this item can no longer be decided. */
const isRefusal = (error: unknown) =>
  error instanceof ApiError && (error.status === 409 || error.status === 404);

interface CardProps {
  owner: string;
  roomName: string;
  /** The item left the list; the section announces `message`. */
  onDone: (id: string, message: string) => void;
}

function CardShell({
  label,
  roomName,
  expiresAt,
  children,
}: {
  label: string;
  roomName: string;
  expiresAt: string;
  children: ReactNode;
}) {
  const heading = useId();
  return (
    <li>
      <article aria-labelledby={heading} className={card}>
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <h3 id={heading} className="text-base font-semibold text-ink">
            {label}
          </h3>
          <span className="room-tag max-w-full truncate">{roomName}</span>
        </div>
        {children}
        <p className="text-meta text-sub-chip">
          <time dateTime={expiresAt}>{clock.format(new Date(expiresAt))}</time>까지 확인할 수 있어요
        </p>
      </article>
    </li>
  );
}

/** Runs one decision at a time, even for two taps before the first re-render. */
function useOnce() {
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const run = async (action: () => Promise<void>) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    try {
      await action();
    } finally {
      running.current = false;
      setBusy(false);
    }
  };
  return { busy, run };
}

export function HeldCard({ held, owner, roomName, onDone }: CardProps & { held: HeldMessage }) {
  const client = useQueryClient();
  const gate = useRoomAiGate(held.room_id);
  const { busy, run } = useOnce();
  const [draft, setDraft] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [offerSettings, setOfferSettings] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const fieldId = useId();
  const editing = draft !== null;
  const hasHiddenRoomText =
    held.findings.some((f) => f.kind === 'other_room') || held.text.includes(HIDDEN_ROOM_TEXT);
  const hasPrivateValue = held.findings.some((f) => f.kind === 'disclosure');

  useEffect(() => {
    if (editing) field.current?.focus();
  }, [editing]);

  const decide = (decision: HeldDecision) =>
    run(async () => {
      setProblem(null);
      setOfferSettings(false);
      const queryKey = reviewKeys.held(owner, held.room_id);
      try {
        const masked = await decideHeld(held, decision);
        // A read that started before the decision must not bring the item back.
        await client.cancelQueries({ queryKey });
        client.setQueryData<HeldMessage[]>(queryKey, (list) =>
          list?.filter((h) => h.id !== held.id),
        );
        onDone(held.id, heldResult(decision.action, masked));
      } catch (error) {
        if (isGateError(error)) {
          gate.refresh();
          setProblem(DISCONNECTED);
          return;
        }
        const reason = errorBody(error).reason;
        const gone =
          isRefusal(error) &&
          (reason === 'not_pending' || (error instanceof ApiError && error.status === 404));
        if (isRefusal(error) && !gone) {
          setProblem(heldRefusal(reason));
          setOfferSettings(mayNeedDisclosure(reason));
          return;
        }
        const fresh = await client
          .fetchQuery({ queryKey, queryFn: () => fetchHeld(held.room_id), staleTime: 0 })
          .catch(() => undefined);
        if (fresh?.some((h) => h.id === held.id))
          setProblem(gone ? heldRefusal(null) : UNKNOWN_OPEN);
        else if (gone) onDone(held.id, '기한이 지났거나 이미 처리한 메시지예요.');
        else if (fresh) onDone(held.id, UNKNOWN_GONE);
        else setProblem(UNKNOWN);
      }
    });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const text = draft?.trim();
    if (!text || gate.readOnly) return;
    if (text.includes(HIDDEN_ROOM_TEXT)) {
      setProblem(`${HIDDEN_ROOM_TEXT} 자리를 지우거나 보낼 말로 바꿔 주세요.`);
      return;
    }
    void decide({ action: 'revise', text });
  };

  return (
    <CardShell label="보류된 메시지" roomName={roomName} expiresAt={held.expires_at}>
      {editing ? null : (
        <p className="text-base whitespace-pre-wrap text-ink [overflow-wrap:anywhere]">
          {held.text}
        </p>
      )}
      {held.findings.length > 0 ? (
        <ChipRow label="보호 이유">
          {held.findings.map((f) => (
            <Chip key={`${f.kind}:${f.label}`} variant="guard">
              {f.label}
            </Chip>
          ))}
        </ChipRow>
      ) : null}
      {hasPrivateValue ? (
        <p className="text-sm text-sub-chip">
          비공개로 둔 정보가 있어 멈췄어요. 고쳐 쓰거나 공개 설정을 바꾸면 보낼 수 있어요.
        </p>
      ) : null}
      {hasHiddenRoomText ? (
        <p className="text-sm text-sub-chip">
          다른 방에서 온 말은 가려서 보여 드려요. 그대로 승인하면 가린 말도 함께 보내요.
        </p>
      ) : null}
      {problem ? (
        <p role="alert" className="text-sm text-brand-ink">
          {problem}
        </p>
      ) : null}
      {hasPrivateValue || offerSettings ? (
        <Link
          to={`/rooms/${encodeURIComponent(held.room_id)}/privacy`}
          state={fromState(REVIEW_PATH)}
          className={`${textAction} -ml-2 self-start`}
        >
          이 방의 공개 설정
        </Link>
      ) : null}
      {editing ? (
        <form className="flex flex-col gap-3" onSubmit={submit}>
          <label htmlFor={fieldId} className="text-sm font-semibold text-ink">
            보낼 글
          </label>
          <textarea
            ref={field}
            id={fieldId}
            value={draft}
            maxLength={MESSAGE_MAX_LENGTH}
            rows={4}
            disabled={busy}
            onChange={(event) => setDraft(event.target.value)}
            className="felt-input min-h-28 w-full resize-none rounded-action px-3 py-2 text-base text-ink"
          />
          <div className="flex gap-2">
            <button
              type="button"
              className={`${secondary} flex-1`}
              disabled={busy}
              onClick={() => {
                setDraft(null);
                setProblem(null);
                setTimeout(() => editButton.current?.focus(), 0);
              }}
            >
              취소
            </button>
            <button
              type="submit"
              className={`${primary} flex-1`}
              disabled={busy || gate.readOnly || !draft.trim()}
            >
              고쳐서 보내기
            </button>
          </div>
        </form>
      ) : (
        <div className="grid grid-cols-3 gap-2">
          <button
            type="button"
            className={secondary}
            disabled={busy}
            onClick={() => void decide({ action: 'reject' })}
          >
            거절
          </button>
          <button
            ref={editButton}
            type="button"
            className={secondary}
            disabled={busy || gate.readOnly}
            onClick={() => {
              setProblem(null);
              setDraft(held.text);
            }}
          >
            수정
          </button>
          <button
            type="button"
            className={primary}
            disabled={busy || gate.readOnly}
            onClick={() => void decide({ action: 'approve' })}
          >
            승인
          </button>
        </div>
      )}
    </CardShell>
  );
}

export function ApprovalCard({
  approval,
  owner,
  roomName,
  onDone,
}: CardProps & { approval: ApprovalView }) {
  const client = useQueryClient();
  const gate = useRoomAiGate(approval.room_id);
  const { busy, run } = useOnce();
  const [problem, setProblem] = useState<string | null>(null);
  const kind = approvalKind(approval.kind);

  const decide = (approve: boolean) =>
    run(async () => {
      setProblem(null);
      const queryKey = reviewKeys.approvals(owner);
      try {
        const next = await decideApproval(approval.id, approve);
        await client.cancelQueries({ queryKey });
        client.setQueryData<ApprovalView[]>(queryKey, (list) =>
          list?.map((a) => (a.id === next.id ? next : a)),
        );
        onDone(
          approval.id,
          approve
            ? (kind.approved ?? '요청을 허용했어요.')
            : (kind.rejected ?? '요청을 거절했어요.'),
        );
      } catch (error) {
        if (isGateError(error)) {
          gate.refresh();
          setProblem(DISCONNECTED);
          return;
        }
        // Never resend the decision: a changed summary is a new id the owner must press again.
        const fresh = await client
          .fetchQuery({ queryKey, queryFn: fetchApprovals, staleTime: 0 })
          .catch(() => undefined);
        if (!fresh) {
          setProblem(UNKNOWN);
          return;
        }
        const outcome = refusedApproval(approval, fresh);
        if (outcome === 'open') setProblem(approvalRefusal(approval.kind, errorBody(error).reason));
        else onDone(approval.id, REFUSED_APPROVAL_TEXT[outcome]);
      }
    });

  return (
    <CardShell label={kind.label} roomName={roomName} expiresAt={approval.expires_at}>
      <p className="text-base whitespace-pre-wrap text-ink [overflow-wrap:anywhere]">
        {approval.summary}
      </p>
      <p className="text-sm text-sub-chip">{kind.note}</p>
      {problem ? (
        <p role="alert" className="text-sm text-brand-ink">
          {problem}
        </p>
      ) : null}
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          className={secondary}
          disabled={busy}
          onClick={() => void decide(false)}
        >
          거절
        </button>
        <button
          type="button"
          className={primary}
          disabled={busy || gate.readOnly}
          onClick={() => void decide(true)}
        >
          허용
        </button>
      </div>
    </CardShell>
  );
}
