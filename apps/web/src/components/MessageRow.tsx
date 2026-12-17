import { withKoreanParticle } from '@dadeul/room-protocol';
import type { AgentMessage, Member, TextMessage } from '../api';
import { serviceLabel } from '../api';
import { Avatar } from './Avatar';
import { Chip, ChipRow } from './Chip';
import { MessageText } from './MessageText';
import { MessageTime } from './MessageTime';
import { ServiceBadge } from './ServiceBadge';

const bubbleBase =
  'min-w-0 max-w-[min(69vw,420px)] whitespace-pre-wrap break-keep px-3 py-2 text-[15px] leading-[1.5] [overflow-wrap:anywhere]';

/** A message typed by another person: avatar, name, white bubble. */
export function PersonMessageRow({ message, sender }: { message: TextMessage; sender: Member }) {
  return (
    <article aria-label={`${sender.name}의 메시지`} className="flex items-start gap-2">
      <Avatar name={sender.name} tone={sender.tone} decorative />
      <div className="min-w-0">
        <div className="mb-[3px] text-xs text-sub">{sender.name}</div>
        <div className="flex items-end gap-1.5">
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
    <article aria-label="내 메시지" className="flex items-end justify-end gap-1.5">
      <MessageTime sentAt={message.sentAt} />
      <p className={`${bubbleBase} rounded-[14px_4px_14px_14px] bg-brand text-on-brand`}>
        <MessageText text={message.text} />
      </p>
    </article>
  );
}

/**
 * An AI speaking for its owner: avatar with service dot, "<owner>의 AI" and
 * the service badge, a bordered bubble with chips, and an optional note that
 * the real agent will follow up.
 */
export function AgentMessageRow({ message, owner }: { message: AgentMessage; owner: Member }) {
  const responder = message.answeredBy === 'proxy' ? '대리인' : '실제 에이전트';
  const speaker = `${owner.name}의 AI`;
  return (
    <article
      aria-label={`${speaker}(${serviceLabel[message.service]})의 메시지 · ${responder}`}
      data-answered-by={message.answeredBy}
      className="flex items-start gap-2"
    >
      <Avatar name={owner.name} tone={owner.tone} service={message.service} decorative />
      <div className="min-w-0">
        <div className="mb-[3px] text-xs text-sub">
          {speaker}
          <ServiceBadge service={message.service} />
          <span className="ml-1.5">{responder}</span>
        </div>
        <div className="flex items-end gap-1.5">
          <div className={`${bubbleBase} rounded-[4px_14px_14px_14px] border border-line bg-fill`}>
            <p>
              <MessageText text={message.text} />
            </p>
            {message.chips.length > 0 ? (
              <ChipRow label="근거와 보호" className="mt-1.5">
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
        {message.pendingNote ? (
          <p className="mt-1 flex items-center gap-[5px] text-[10.5px] text-sub">
            <span
              aria-hidden
              className={`size-1.5 flex-none rounded-full ${message.service === 'dots' ? 'bg-dots' : 'bg-duet'}`}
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
 * show only that it was the owner's AI and who answered, with no badge or chips.
 */
export function AiTextRow({
  message,
  owner,
}: {
  message: TextMessage & { answeredBy: 'proxy' | 'agent' };
  owner: Member;
}) {
  // An agent post through MCP says it spoke for its owner (spec 021 FR-006).
  const isAgent = message.answeredBy === 'agent';
  const responder = isAgent ? '대신 전함' : '대리인';
  // Spec 022 US4.5: "<owner>의 AI(Claude)", the provider's display name only.
  const speaker =
    isAgent && message.providerName
      ? `${owner.name}의 AI(${message.providerName})`
      : `${owner.name}의 AI`;
  return (
    <article
      aria-label={`${speaker}의 메시지 · ${responder}`}
      data-answered-by={message.answeredBy}
      className="flex items-start gap-2"
    >
      <Avatar name={owner.name} tone={owner.tone} decorative />
      <div className="min-w-0">
        <div className="mb-1 flex items-center gap-1 text-xs font-semibold text-sub">
          {isAgent && message.providerName && (
            <span aria-hidden className="rounded border border-line bg-surface px-1">
              {message.providerName.slice(0, 1)}
            </span>
          )}
          <span>
            {isAgent ? (
              `${withKoreanParticle(speaker, '이/가')} 대신 전함`
            ) : (
              <>
                {speaker}
                <span className="ml-1.5">{responder}</span>
              </>
            )}
          </span>
        </div>
        <div className="flex items-end gap-1.5">
          <p className={`${bubbleBase} rounded-[4px_14px_14px_14px] border border-line bg-fill`}>
            <MessageText text={message.text} />
          </p>
          <MessageTime sentAt={message.sentAt} />
        </div>
      </div>
    </article>
  );
}

export function SystemLine({ text }: { text: string }) {
  return (
    <p className="mx-auto w-fit max-w-full rounded-xl bg-fill px-3 py-1.5 text-center text-xs text-sub">
      {text}
    </p>
  );
}
