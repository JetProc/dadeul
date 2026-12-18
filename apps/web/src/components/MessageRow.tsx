import { withKoreanParticle } from '@dadeul/room-protocol';
import type { AgentMessage, Member, TextMessage } from '../api';
import { AiAvatar, AiBadge, aiName } from './AiAvatar';

import { Avatar } from './Avatar';
import { Chip, ChipRow } from './Chip';
import { MessageText } from './MessageText';
import { MessageTime } from './MessageTime';

const bubbleBase =
  'min-w-0 max-w-[min(69vw,420px)] whitespace-pre-wrap break-keep px-3 py-2 text-base leading-[1.5] [overflow-wrap:anywhere]';
const aiBubble =
  'min-w-0 max-w-[min(69vw,420px)] whitespace-pre-wrap break-keep rounded-[4px_14px_14px_14px] border border-ai-line border-l-2 border-l-ai-accent bg-ai-surface px-3 py-2 text-base leading-[1.5] [overflow-wrap:anywhere]';

function SenderLabel({ name, ai = false }: { name: string; ai?: boolean }) {
  return (
    <div
      className={`mb-1 flex flex-wrap items-center gap-2 text-sm font-semibold [overflow-wrap:anywhere] ${ai ? 'text-ink' : 'text-sub'}`}
    >
      {ai ? <AiBadge /> : null}
      <span>{name}</span>
    </div>
  );
}

/** A message typed by another person: square initial avatar, gray name, white bubble. */
export function PersonMessageRow({ message, sender }: { message: TextMessage; sender: Member }) {
  return (
    <article aria-label={`${sender.name}의 메시지`} className="flex items-start gap-2">
      <Avatar name={sender.name} tone={sender.tone} decorative />
      <div className="min-w-0">
        <SenderLabel name={sender.name} />
        <div className="flex items-end gap-2">
          <p className={`${bubbleBase} rounded-[4px_14px_14px_14px] bg-surface`}>
            <MessageText text={message.text} />
          </p>
          <MessageTime sentAt={message.sentAt} />
        </div>
      </div>
    </article>
  );
}

/** A message the current user sent: right-aligned brand bubble, no avatar. */
export function MyMessageRow({ message }: { message: TextMessage }) {
  return (
    <article aria-label="내 메시지" className="flex items-end justify-end gap-2">
      <MessageTime sentAt={message.sentAt} />
      <p className={`${bubbleBase} rounded-[14px_4px_14px_14px] bg-brand text-on-brand`}>
        <MessageText text={message.text} />
      </p>
    </article>
  );
}

function Evidence({ owner, message }: { owner: Member; message: TextMessage | AgentMessage }) {
  if (message.answeredBy === 'proxy')
    return (
      <details className="mt-1 text-meta text-fact">
        <summary className="min-h-11 cursor-pointer py-3 [overflow-wrap:anywhere]">
          {withKoreanParticle(owner.name, '이/가')} 허용한 정보로 답했어요 ⓘ
        </summary>
        위임 카드에서 허용한 정보만 사용
      </details>
    );
  if (message.kind !== 'text' || message.answeredBy !== 'agent' || !message.evidence) return null;
  return (
    <p className="mt-1 text-meta text-fact">
      {message.evidence === 'calendar' ? '캘린더에서 직접 확인했어요' : '직접 확인했어요'}
    </p>
  );
}
export function AgentMessageRow({ message, owner }: { message: AgentMessage; owner: Member }) {
  const speaker = aiName(owner);
  return (
    <article
      aria-label={`${speaker}의 메시지`}
      data-answered-by={message.answeredBy}
      className="flex items-start gap-2"
    >
      <AiAvatar profile={owner.profile} />
      <div className="min-w-0">
        <SenderLabel name={speaker} ai />
        <div className="flex items-end gap-2">
          <div className={aiBubble}>
            <p>
              <MessageText text={message.text} />
            </p>
            {message.chips.length > 0 ? (
              <ChipRow label="근거와 보호" className="mt-2">
                {message.chips.map((chip) => (
                  <Chip key={`${chip.variant}:${chip.label}`} variant={chip.variant}>
                    {chip.label}
                  </Chip>
                ))}
              </ChipRow>
            ) : null}
          </div>
          <MessageTime sentAt={message.sentAt} />
        </div>
        <Evidence owner={owner} message={message} />
        {message.pendingNote ? (
          <p className="mt-1 flex items-center gap-2 text-meta text-sub">
            <span
              aria-hidden
              className={`size-2 flex-none rounded-full ${message.service === 'dots' ? 'bg-dots' : 'bg-duet'}`}
            />
            {message.pendingNote}
          </p>
        ) : null}
      </div>
    </article>
  );
}

/**
 * An AI spoke for its owner, but the server did not say which service or what it checked:
 * show only that it was the owner's AI and who answered, with no provider badge or chips.
 */
export function aiSourceLabel(
  owner: Member,
  message: { answeredBy: 'proxy' | 'agent'; providerName?: string; replyTo?: string },
): string {
  if (message.answeredBy === 'proxy') return `${owner.name}의 AI · 바로 답변`;
  const speaker = `${owner.name}의 ${message.providerName ?? 'AI'}`;
  return message.replyTo ? `${withKoreanParticle(speaker, '이/가')} 대신 전함` : speaker;
}

export function AiTextRow({
  message,
  owner,
}: {
  message: TextMessage & { answeredBy: 'proxy' | 'agent' };
  owner: Member;
}) {
  const speaker =
    message.answeredBy === 'proxy'
      ? `${owner.name}의 AI`
      : `${owner.name}의 ${message.providerName ?? 'AI'}`;
  const label = aiSourceLabel(owner, message);
  return (
    <article
      aria-label={`${speaker}의 메시지`}
      data-answered-by={message.answeredBy}
      className="flex items-start gap-2"
    >
      <AiAvatar profile={owner.profile} />
      <div className="min-w-0">
        <SenderLabel name={label} ai />
        <div className="flex items-end gap-2">
          <p className={aiBubble}>
            <MessageText text={message.text} />
          </p>
          <MessageTime sentAt={message.sentAt} />
        </div>
        <Evidence owner={owner} message={message} />
      </div>
    </article>
  );
}

export function SystemLine({ text }: { text: string }) {
  return (
    <p className="mx-auto w-fit max-w-full rounded-xl bg-fill px-3 py-2 text-center text-meta text-sub">
      {text}
    </p>
  );
}
