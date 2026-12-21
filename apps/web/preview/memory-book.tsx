import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { MemoryHome, type MemoryHomeSummary } from '../src/features/memory/MemoryHome';
import '../src/fonts.css';
import '../src/index.css';
import '../src/app-shell.css';

const summary: MemoryHomeSummary = {
  assistant: { provider_name: '뮤즈' },
  connect_action: { label: '비서 연결하기', href: '/settings/agents/connect' },
  pending_count: 3,
  categories: [
    {
      slug: 'food',
      name: '먹는 것',
      stitches: 3,
      label: '잘 알아요',
      confirmed_items: 4,
      active_rules: 1,
      lock: 'half',
      filled: true,
    },
    {
      slug: 'schedule',
      name: '시간·일정',
      stitches: 1,
      label: '조금 알아요',
      confirmed_items: 2,
      active_rules: 0,
      lock: 'closed',
      filled: true,
    },
    ...[
      ['favorites', '좋아하는 것'],
      ['dates', '챙길 날'],
      ['errands', '심부름·집안일'],
      ['location', '장소·이동'],
      ['contact', '연락·말투'],
      ['health', '건강·주의'],
    ].map(([slug = '', name = '']) => ({
      slug,
      name,
      stitches: 0,
      label: '아직 몰라요',
      confirmed_items: 0,
      active_rules: 0,
      lock: 'closed' as const,
      filled: false,
    })),
  ],
  empty_collapsed_label: '더 알려 줄래요?',
};

const root = document.querySelector('#root');
if (root) {
  createRoot(root).render(
    <MemoryRouter initialEntries={['/settings/agents']}>
      <MemoryHome summary={summary} />
    </MemoryRouter>,
  );
}
