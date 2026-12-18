import { render, screen, within } from '@testing-library/react';
import { AiAvatar } from './AiAvatar';
import { AiTextRow } from './MessageRow';

const owner = { id: 'u_a', name: '가온', tone: 1 as const };
const base = {
  kind: 'text' as const,
  id: 'm1',
  senderId: 'u_a',
  text: '금요일 좋아요',
  sentAt: '2026-12-16T09:00:00Z',
};

it('shows the verified source label and never infers verification from provider or message content (spec 035 FR-005)', () => {
  render(
    <AiTextRow
      message={{ ...base, text: '일정을 읽었어요', answeredBy: 'agent', providerName: 'Claude' }}
      owner={owner}
    />,
  );
  const row = screen.getByRole('article', { name: '가온의 Claude의 메시지' });
  expect(within(row).getByText('가온의 Claude')).toBeVisible();
  expect(within(row).queryByText(/직접 확인|대리인/)).toBeNull();
});

it('labels a proxy answer, an actual assistant answer, and a relayed request distinctly', () => {
  const { rerender } = render(
    <AiTextRow message={{ ...base, answeredBy: 'proxy' }} owner={owner} />,
  );
  expect(screen.getByText('가온의 AI · 바로 답변')).toBeVisible();
  expect(screen.getByRole('article', { name: '가온의 AI의 메시지' })).toBeVisible();
  rerender(
    <AiTextRow
      message={{ ...base, answeredBy: 'agent', providerName: 'Claude', replyTo: 'm0' }}
      owner={owner}
    />,
  );
  expect(screen.getByText('가온의 Claude가 대신 전함')).toBeVisible();
  rerender(
    <AiTextRow message={{ ...base, answeredBy: 'agent', providerName: 'Claude' }} owner={owner} />,
  );
  expect(screen.getByText('가온의 Claude')).toBeVisible();
});

it.each([
  ['direct', '직접 확인했어요'],
  ['calendar', '캘린더에서 직접 확인했어요'],
] as const)('renders only server evidence %s', (evidence, label) => {
  render(<AiTextRow message={{ ...base, answeredBy: 'agent', evidence }} owner={owner} />);
  expect(screen.getByText(label)).toBeVisible();
});
it('uses the card disclosure for proxy output even with competing evidence', () => {
  render(
    <AiTextRow message={{ ...base, answeredBy: 'proxy', evidence: 'calendar' }} owner={owner} />,
  );
  expect(screen.getByText(/허용한 정보로/)).toBeVisible();
  expect(screen.queryByText(/직접 확인|대리인/)).toBeNull();
});

it('keeps the AI avatar border solid without dashed stitching', () => {
  const { container } = render(<AiAvatar profile={{ face: 0, color: 0 }} />);
  const svg = container.querySelector('svg');
  expect(svg).toHaveClass('border', 'border-ai-line');
  expect(svg).not.toHaveClass('border-dashed');
});
