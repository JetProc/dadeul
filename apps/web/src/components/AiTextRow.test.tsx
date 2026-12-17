import { render, screen, within } from '@testing-library/react';
import { AiTextRow } from './MessageRow';

const owner = { id: 'u_a', name: '가온', tone: 1 as const };
const base = {
  kind: 'text' as const,
  id: 'm1',
  senderId: 'u_a',
  text: '금요일 좋아요',
  sentAt: '2026-12-16T09:00:00Z',
};

it('never infers verification from provider or message content', () => {
  render(
    <AiTextRow
      message={{ ...base, text: '일정을 읽었어요', answeredBy: 'agent', providerName: 'Claude' }}
      owner={owner}
    />,
  );
  const row = screen.getByRole('article', { name: '가온의 AI의 메시지' });
  expect(within(row).queryByText(/직접 확인|Claude|대리인/)).toBeNull();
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
