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

describe('AiTextRow (spec 021 FR-006)', () => {
  it("marks an agent post as the owner's AI speaking for them, apart from people", () => {
    render(<AiTextRow message={{ ...base, answeredBy: 'agent' }} owner={owner} />);
    const row = screen.getByRole('article', { name: '가온의 AI의 메시지 · 대신 전함' });
    expect(within(row).getByText('가온의 AI가 대신 전함')).toBeVisible();
    expect(row).toHaveAttribute('data-answered-by', 'agent');
  });

  it('keeps the proxy label for proxies', () => {
    render(<AiTextRow message={{ ...base, answeredBy: 'proxy' }} owner={owner} />);
    expect(
      screen.getByRole('article', { name: '가온의 AI의 메시지 · 대리인' }),
    ).toBeInTheDocument();
  });

  it("022 US4.5 names the provider's display name after the owner's AI", () => {
    render(
      <AiTextRow
        message={{ ...base, answeredBy: 'agent', providerName: 'Claude' }}
        owner={owner}
      />,
    );
    const row = screen.getByRole('article', { name: '가온의 AI(Claude)의 메시지 · 대신 전함' });
    expect(within(row).getByText('가온의 AI(Claude)가 대신 전함')).toBeVisible();
  });
});
