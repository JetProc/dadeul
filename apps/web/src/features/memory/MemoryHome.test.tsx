import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';
import { MemoryHome, type MemoryHomeSummary } from './MemoryHome';

const summary: MemoryHomeSummary = {
  assistant: null,
  connect_action: { label: '비서 연결하기', href: '/settings/agents/connect' },
  pending_count: 0,
  categories: [
    {
      slug: 'food',
      name: '먹는 것',
      stitches: 2,
      label: '조금 알아요',
      confirmed_items: 3,
      active_rules: 0,
      lock: 'closed',
      filled: true,
    },
  ],
  empty_collapsed_label: '더 알려 줄래요?',
};

function view(value: MemoryHomeSummary) {
  return render(
    <MemoryRouter initialEntries={['/settings/agents']}>
      <MemoryHome summary={value} />
    </MemoryRouter>,
  );
}

describe('memory home view', () => {
  it('uses the server summary and active app tab, with no pending notice at zero', () => {
    view(summary);
    expect(screen.getByText('조금 알아요')).toBeVisible();
    expect(screen.getByRole('link', { name: '내 AI' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: '비서 연결하기' })).toHaveAttribute(
      'href',
      '/settings/agents/connect',
    );
    expect(screen.queryByRole('link', { name: /새로 알게 된 것/ })).not.toBeInTheDocument();
  });

  it('links to connection management and the pending candidate queue', () => {
    view({ ...summary, assistant: { provider_name: '뮤즈' }, pending_count: 3 });
    expect(screen.getByRole('link', { name: '뮤즈와 함께 써요' })).toHaveAttribute(
      'href',
      '/settings/agents/connect',
    );
    expect(
      screen.getByRole('link', { name: '새로 알게 된 것 3개, 맞는지 봐 주세요' }),
    ).toHaveAttribute('href', '/settings/agents/queue');
  });

  it('always links to the review screen, with a number only when items wait (spec 052 US4.1)', () => {
    view(summary);
    expect(screen.getByRole('link', { name: '확인할 것과 지난 기록' })).toHaveAttribute(
      'href',
      '/settings/agents/review',
    );
    expect(screen.queryByRole('link', { name: /확인을 기다리는 것/ })).toBeNull();
  });
});
