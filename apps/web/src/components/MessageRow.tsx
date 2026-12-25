import { withKoreanParticle } from '@dadeul/room-protocol';
import type { ReactNode } from 'react';
import type { AgentMessage, Member, TextMessage } from '../api';
import { AiAvatar, AiBadge, aiName } from './AiAvatar';
import { Avatar } from './Avatar';
import { Chip, ChipRow } from './Chip';
import { Icon } from './Icon';
import { MessageText } from './MessageText';
import { MessageTime } from './MessageTime';

const bubbleBase =
  'min-w-0 max-w-[min(100%,420px)] whitespace-pre-wrap break-keep rounded-bubble px-3 py-2 text-base leading-[1.4] [overflow-wrap:anywhere]';
const aiBubble =
  'felt-bubble felt-bubble-ai min-w-0 max-w-[min(100%,420px)] whitespace-pre-wrap break-keep rounded-bubble rounded-tl-[4px] border border-ai-line bg-ai-surface px-3 py-2.5 text-base leading-[1.45] text-on-ai-surface [overflow-wrap:anywhere]';

function SenderLabel({ name, ai = false }: { name: string; ai?: boolean }) {
  return (
    <div className="mb-1 flex flex-wrap items-center gap-1 text-footnote font-semibold [overflow-wrap:anywhere]">
      <span className={ai ? 'text-ink' : 'text-sub-chip'}>{name}</span>
      {ai ? <AiBadge /> : null}
    </div>
  );
}

/** A message typed by another person: rounded-square avatar, muted name, paper bubble. */
export function PersonMessageRow({ message, sender }: { message: TextMessage; sender: Member }) {
  return (
    <article aria-label={`${sender.name}의 메시지`} className="flex items-start gap-2">
      <Avatar name={sender.name} photoId={sender.photoId} tone={sender.tone} decorative />
      <div className="min-w-0 flex-1">
        <SenderLabel name={sender.name} />
        <div className="flex items-end gap-1.5">
          <p
            className={`${bubbleBase} felt-bubble rounded-tl-[4px] border border-line bg-surface text-ink`}
          >
            <MessageText text={message.text} />
          </p>
          <MessageTime sentAt={message.sentAt} />
        </div>
      </div>
    </article>
  );
}

/** A message the current user sent: right-aligned raspberry bubble, no avatar. */
export function MyMessageRow({ message }: { message: TextMessage }) {
  return (
    <article aria-label="내 메시지" className="flex items-end justify-end gap-1.5 pl-10">
      <MessageTime sentAt={message.sentAt} />
      <p
        className={`${bubbleBase} felt-bubble felt-bubble-mine rounded-tr-[4px] bg-brand text-on-brand`}
      >
        <MessageText text={message.text} onBrand />
      </p>
    </article>
  );
}

function Evidence({ owner, message }: { owner: Member; message: TextMessage | AgentMessage }) {
  if (message.kind === 'text' && message.ownerConfirmed)
    return (
      <p className="mt-1 text-meta text-sub-chip [overflow-wrap:anywhere]">
        {withKoreanParticle(owner.name, '이/가')} 확인하고 보냈어요
      </p>
    );
  if (message.answeredBy === 'proxy')
    return (
      <details className="mt-1 text-meta text-sub-chip">
        <summary className="inline-flex min-h-12 cursor-pointer items-center gap-1 py-2 [overflow-wrap:anywhere]">
          <span>{withKoreanParticle(owner.name, '이/가')} 허용한 정보로 답했어요</span>
          <Icon name="info" size={14} />
        </summary>
        <span className="block">위임 카드에서 허용한 정보만 사용</span>
      </details>
    );
  if (message.kind !== 'text' || message.answeredBy !== 'agent' || !message.evidence) return null;
  return (
    <p className="mt-1 flex min-h-12 items-center gap-1 text-meta text-sub-chip">
      <span>
        {message.evidence === 'calendar' ? '캘린더에서 직접 확인했어요' : '직접 확인했어요'}
      </span>
      <Icon name="info" size={14} />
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
      <div className="min-w-0 flex-1">
        <SenderLabel name={speaker} ai />
        <div className="flex items-end gap-1.5">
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
  message: Pick<TextMessage, 'providerName' | 'replyTo' | 'ownerConfirmed'> & {
    answeredBy: 'proxy' | 'agent';
  },
): string {
  const custom = owner.profile?.name;
  if (message.answeredBy === 'proxy')
    return `${withKoreanParticle(custom ?? `${owner.name}의 AI`, '이/가')} ${
      message.ownerConfirmed ? '대신 전함' : '바로 답변'
    }`;
  const speaker = custom ?? `${owner.name}의 ${message.providerName ?? 'AI'}`;
  return message.replyTo ? `${withKoreanParticle(speaker, '이/가')} 대신 전함` : speaker;
}

export function AiTextRow({
  message,
  owner,
  basis,
}: {
  message: TextMessage & { answeredBy: 'proxy' | 'agent' };
  owner: Member;
  /** The owner's private view of what the server used (spec 051), instead of the shared line. */
  basis?: ReactNode;
}) {
  const custom = owner.profile?.name;
  const speaker =
    custom ??
    (message.answeredBy === 'proxy'
      ? `${owner.name}의 AI`
      : `${owner.name}의 ${message.providerName ?? 'AI'}`);
  const label = aiSourceLabel(owner, message);
  return (
    <article
      aria-label={`${speaker}의 메시지`}
      data-answered-by={message.answeredBy}
      className="flex items-start gap-2"
    >
      <AiAvatar
        profile={owner.profile}
        service={message.answeredBy === 'agent' ? message.providerName : undefined}
      />
      <div className="min-w-0 flex-1">
        <SenderLabel name={label} ai />
        <div className="flex items-end gap-1.5">
          <p className={aiBubble}>
            <MessageText text={message.text} />
          </p>
          <MessageTime sentAt={message.sentAt} />
        </div>
        {basis ?? <Evidence owner={owner} message={message} />}
      </div>
    </article>
  );
}

export function SystemLine({ text }: { text: string }) {
  return (
    <p className="system-line mx-auto w-fit max-w-full rounded-full bg-fill px-3 py-1 text-center text-footnote break-keep text-sub-chip">
      {text}
    </p>
  );
}
