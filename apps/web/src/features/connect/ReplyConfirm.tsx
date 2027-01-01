import { JOIN_MESSAGES } from '@dadeul/room-protocol';
import { useQuery } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { Link, useParams } from 'react-router';
import {
  confirmReply,
  fetchReplyView,
  prepareReply,
  type ReplyPrepared,
  type ReplyView,
} from '../../api/agents';
import { ApiError } from '../../api/http';
import { PublicCard } from '../../components/PublicCard';
import { PENDING_PATH } from '../review/rules';

const primary =
  'felt-brand felt-press min-h-12 flex-1 rounded-action bg-brand px-4 text-base font-semibold text-on-brand focus-visible:ring-2 focus-visible:ring-brand-ink focus-visible:outline-none disabled:opacity-50';
const secondary =
  'felt-control felt-press min-h-12 flex-1 rounded-action border border-line bg-surface px-4 text-base font-semibold text-ink focus-visible:ring-2 focus-visible:ring-brand-ink focus-visible:outline-none disabled:opacity-50';

function messageOf(error: unknown): string {
  if (error instanceof ApiError) {
    const body = error.body as { error?: string; message?: string } | undefined;
    if (body?.error === 'reply_owner_only') return JOIN_MESSAGES.reply_owner_only;
    if (body?.error === 'reply_used') return JOIN_MESSAGES.reply_used;
    if (error.status === 429) return JOIN_MESSAGES.rate_limited;
    if (error.status === 410 || error.status === 404) return JOIN_MESSAGES.read_only_ended;
    if (body?.message) return body.message;
  }
  return JOIN_MESSAGES.ai_blocked;
}

/**
 * Reply confirmation (spec 035 FR-034–FR-036): the URL has no draft text. The owner pastes the
 * draft shown by their assistant in the conversation, previews the server's checked text, and
 * confirms once with "보내기". GET never posts.
 */
export function ReplyConfirm({ replyRef: replyRefProp }: { replyRef?: string } = {}) {
  const params = useParams();
  const replyRef = replyRefProp ?? params.replyRef ?? params.reply_ref ?? undefined;
  const viewQuery = useQuery<ReplyView>({
    queryKey: ['reply', replyRef ?? 'intent'],
    queryFn: () => fetchReplyView(replyRef),
    retry: false,
  });
  const [draft, setDraft] = useState('');
  const [prepared, setPrepared] = useState<ReplyPrepared | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [held, setHeld] = useState(false);

  if (viewQuery.isPending)
    return (
      <PublicCard title="답장 확인" standaloneBackTo="/">
        <p role="status">답장을 확인하는 중이에요</p>
      </PublicCard>
    );
  if (viewQuery.isError || !viewQuery.data)
    return (
      <PublicCard title="답장 확인" standaloneBackTo="/">
        <p role="alert" className="text-sm text-brand-ink">
          {messageOf(viewQuery.error)}
        </p>
      </PublicCard>
    );

  const view = viewQuery.data;
  const changeDraft = (value: string) => {
    setDraft(value);
    setPrepared(null);
    setProblem(null);
    setDone(null);
    setHeld(false);
  };

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft.trim()) return;
    setBusy(true);
    setProblem(null);
    try {
      if (!prepared) {
        const next = await prepareReply(replyRef, draft);
        setPrepared(next);
        return;
      }
      const result = await confirmReply(
        replyRef,
        draft,
        prepared.display_hash,
        prepared.confirm_nonce,
      );
      setHeld(result.status === 'held');
      if (result.status === 'posted') setDone('답장을 보냈어요.');
      else if (result.status === 'held') setDone('이 답장은 확인이 필요해요. 주인에게만 보여요.');
      else setDone(result.message ?? JOIN_MESSAGES.ai_blocked);
      setPrepared(null);
    } catch (error) {
      setProblem(messageOf(error));
      setPrepared(null);
    } finally {
      setBusy(false);
    }
  }

  return (
    <PublicCard title={view.room_name} standaloneBackTo="/">
      <p className="text-sm text-sub">{view.guide || JOIN_MESSAGES.reply_guide}</p>
      <form className="flex flex-col gap-3" onSubmit={onSubmit}>
        <label className="flex flex-col gap-2 text-sm text-sub">
          답장 붙여넣기
          <textarea
            className="felt-input w-full resize-none min-h-28 rounded-action border border-line bg-surface p-3 text-base text-ink"
            value={draft}
            maxLength={view.max_chars}
            onChange={(event) => changeDraft(event.target.value)}
            required
          />
        </label>
        {prepared ? (
          <div className="rounded-lg border border-line bg-surface p-3">
            <p className="text-sm font-semibold">{JOIN_MESSAGES.reply_confirm}</p>
            <p className="mt-2 whitespace-pre-wrap text-sm">{prepared.preview}</p>
          </div>
        ) : null}
        {problem ? (
          <p role="alert" className="text-sm text-brand-ink">
            {problem}
          </p>
        ) : null}
        {done ? (
          <p role="status" className="text-sm">
            {done}
          </p>
        ) : null}
        {held ? (
          <Link
            to={PENDING_PATH}
            className={`${secondary} inline-flex items-center justify-center`}
          >
            보류된 메시지 확인하기
          </Link>
        ) : null}
        <div className="flex gap-3">
          <button type="button" className={secondary} onClick={() => changeDraft('')}>
            {JOIN_MESSAGES.cancel}
          </button>
          <button type="submit" className={primary} disabled={busy || !draft.trim()}>
            {JOIN_MESSAGES.send}
          </button>
        </div>
      </form>
    </PublicCard>
  );
}
