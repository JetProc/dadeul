import { AssistantChoice } from '@dadeul/room-protocol';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { recordHandoff } from '../api/ai-inbox';
import { primary, secondary } from '../features/review/styles';
import { bridge } from '../lib/bridge';
import { moinHandoffEvent } from './Moin';

function assistantApp(provider: string | undefined) {
  switch (provider) {
    case AssistantChoice.Claude:
      return { name: 'Claude', url: 'https://claude.ai/' };
    case AssistantChoice.ChatGPT:
      return { name: 'ChatGPT', url: 'https://chatgpt.com/' };
  }
}

const action =
  'min-h-12 inline-flex items-center px-1 text-sm font-semibold text-brand-ink disabled:opacity-50';
const handoffLabel = '내 AI에게 맡기기';

export function MentionHandoff({
  roomId,
  messageId,
  provider,
  connectionPending,
  retryConnection,
  inbox,
}: {
  roomId: string;
  messageId: string;
  provider: string | undefined;
  connectionPending: boolean;
  retryConnection: (() => void) | undefined;
  /** In the inbox (spec 063): no bubble indent, and button names that tell questions apart. */
  inbox?: {
    name: string;
    /** The owner already pressed it, here or on another device. */
    again: boolean;
    onPressed: () => void;
    onRecorded: () => void;
  };
}) {
  const app = assistantApp(provider);
  const request = [
    `room_id: ${JSON.stringify(roomId)}`,
    `message_id: ${JSON.stringify(messageId)}`,
    '다들에서 room.read로 이 메시지를 찾아 확인해 줘.',
    '이 메시지에 답할 때는 같은 room_id로 room.post를 호출하고 reply_to에 message_id를 넣어 줘.',
  ].join('\n');
  const [copy, setCopy] = useState<'idle' | 'copying' | 'copied' | 'failed'>('idle');

  const retry = useRef<HTMLButtonElement>(null);
  const label = inbox?.again ? '다시 맡기기' : handoffLabel;
  const start = inbox ? (inbox.again ? secondary : primary) : action;
  const named = (text: string) => (inbox ? { 'aria-label': `${text}, ${inbox.name}` } : {});

  // The pressed control is replaced, so its focus would fall back to the top of the page.
  useEffect(() => {
    if ((copy === 'copied' || copy === 'failed') && document.activeElement === document.body)
      retry.current?.focus({ preventScroll: true });
  }, [copy]);

  async function copyRequest() {
    window.dispatchEvent(new Event(moinHandoffEvent));
    setCopy('copying');
    inbox?.onPressed();
    // Recorded on the side: a slow or failed record never holds back the copy or the app.
    recordHandoff(messageId).then(
      () => inbox?.onRecorded(),
      () => {},
    );
    try {
      await navigator.clipboard.writeText(request);
      setCopy('copied');
    } catch {
      setCopy('failed');
    }
  }

  // The link opens directly from the user gesture, while the clipboard write starts
  // before navigation. In the native shell, external navigation opens the system browser.
  const appTarget = bridge.isNative ? undefined : '_blank';

  return (
    <div
      className={
        inbox
          ? 'flex flex-col text-sm text-ink'
          : 'felt-control felt-card mt-1 ml-10 w-fit max-w-[calc(100%-2.5rem)] rounded-card border border-ai-line px-3 text-sm text-ink'
      }
    >
      {inbox ? null : <p className="sr-only">나를 멘션한 메시지예요.</p>}
      {retryConnection ? (
        <div role="alert">
          <p>AI 연결을 확인하지 못했어요.</p>
          <button type="button" className={action} onClick={() => retryConnection()}>
            다시 확인
          </button>
        </div>
      ) : connectionPending ? (
        <button type="button" className={action} disabled>
          {handoffLabel}
        </button>
      ) : !provider ? (
        <>
          <p>AI를 연결한 뒤 답을 맡길 수 있어요.</p>
          <Link className={action} to="/settings/agents/connect">
            {handoffLabel}
          </Link>
        </>
      ) : copy === 'idle' ? (
        app ? (
          <a
            {...named(label)}
            className={start}
            href={app.url}
            target={appTarget}
            rel="noreferrer"
            onClick={() => void copyRequest()}
          >
            {label}
          </a>
        ) : (
          <button
            {...named(label)}
            type="button"
            className={start}
            onClick={() => void copyRequest()}
          >
            {label}
          </button>
        )
      ) : (
        <>
          {!app ? <p>이 AI는 직접 열어 주세요.</p> : null}
          <p role="status" className={inbox ? 'mb-2' : undefined}>
            {copy === 'copying'
              ? '요청을 복사하고 있어요.'
              : copy === 'copied'
                ? '요청을 복사했어요. AI 채팅에 붙여 넣고 보내 주세요.'
                : '자동 복사에 실패했어요. 아래 복사용 원문을 길게 눌러 복사한 뒤 AI 대화에 붙여 넣어 주세요.'}
          </p>
          {copy === 'failed' ? (
            <>
              <p className="mt-2 text-sm font-semibold">복사용 원문</p>
              <textarea
                aria-label="AI에게 보낼 요청"
                className="mt-1 w-full rounded-md border border-ai-line bg-bg p-2 text-ink"
                rows={5}
                value={request}
                readOnly
              />
            </>
          ) : null}
          <div className="flex flex-wrap gap-x-4">
            <button
              {...named('요청 다시 복사')}
              ref={retry}
              type="button"
              className={action}
              onClick={() => void copyRequest()}
              disabled={copy === 'copying'}
            >
              요청 다시 복사
            </button>
            {app ? (
              <a
                {...named(`${app.name} 열기`)}
                className={action}
                href={app.url}
                target={appTarget}
                rel="noreferrer"
              >
                {app.name} 열기
              </a>
            ) : null}
          </div>
        </>
      )}
    </div>
  );
}
