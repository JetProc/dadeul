import { createRoot } from 'react-dom/client';
import { AgentMessageRow, MyMessageRow } from '../src/components/MessageRow';
import '../src/fonts.css';
import '../src/index.css';
import '../src/app-shell.css';

const root = document.querySelector('#root');
if (root) {
  createRoot(root).render(
    <main className="felt-screen mx-auto flex min-h-dvh max-w-shell flex-col gap-4 p-4 text-ink">
      <h1 className="font-title text-title">사정 카드 답변</h1>
      <MyMessageRow
        message={{
          kind: 'text',
          id: 'question',
          senderId: 'friend',
          text: '@가나 매운 거 먹을 수 있어?',
          sentAt: '2026-12-26T09:00:00Z',
        }}
      />
      <AgentMessageRow
        message={{
          kind: 'agent',
          id: 'answer',
          senderId: 'owner',
          service: 'dots',
          answeredBy: 'proxy',
          text: '어려워요.',
          chips: [],
          sentAt: '2026-12-26T09:00:01Z',
        }}
        owner={{ id: 'owner', name: '가나', tone: 2 }}
      />
    </main>,
  );
}
