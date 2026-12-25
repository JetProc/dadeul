import { act, screen, waitFor, within } from '@testing-library/react';
import { createMockRoomApi } from '../api';
import { deferred, FakeChatServer, users } from '../test/chat-socket';
import { renderAt } from '../test/render-chat';
import { renderLive } from '../test/render-live';
import { formatActivity } from './ChatListPage';

describe('ChatListPage', () => {
  it('lists rooms with member counts, last message and a link into the room', async () => {
    renderAt('/');
    expect(screen.getByRole('heading', { name: '채팅' })).toBeInTheDocument();
    const tabs = within(screen.getByRole('navigation', { name: '주 메뉴' }));
    expect(tabs.getByRole('link', { name: '채팅' })).toHaveAttribute('aria-current', 'page');
    expect(tabs.getByRole('link', { name: '내 AI' })).toHaveAttribute('href', '/settings/agents');
    expect(tabs.getByRole('link', { name: '내 정보' })).toHaveAttribute(
      'href',
      '/settings/account',
    );
    const link = await screen.findByRole('link', { name: /대학 동기/ });
    expect(link).toHaveAttribute('href', '/rooms/r_classmates');
    expect(link).toHaveTextContent('4, AI 4');
    expect(link).not.toHaveTextContent('·');
    expect(link.querySelector('.meta-sep')).toBeInTheDocument();
    expect(link).toHaveAttribute('aria-label', '대학 동기, 멤버 4명, AI 4개');
    expect(link).toHaveTextContent('다음 주 저녁 후보');
    expect(screen.getByRole('link', { name: /등산 모임/ })).toHaveTextContent('물 챙겨 와');
  });

  it('shows the brand header and icon actions without a logout link', async () => {
    renderAt('/');
    expect(screen.getByRole('button', { name: '모인 톡 건드리기' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '채팅' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '방 만들기' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '초대 코드로 참여' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '로그아웃' })).not.toBeInTheDocument();
    expect(await screen.findByRole('link', { name: /대학 동기/ })).toBeInTheDocument();
    expect(screen.queryByText(/안읽음/)).not.toBeInTheDocument();
  });

  it('formats activity as time, 어제, this year date, or full date', () => {
    const now = new Date(2026, 11, 18, 12, 0);
    const today = new Date(2026, 11, 18, 9, 5);
    expect(formatActivity(today.toISOString(), now)).toBe(
      new Intl.DateTimeFormat('ko-KR', {
        hour: 'numeric',
        minute: '2-digit',
      }).format(today),
    );
    expect(formatActivity(new Date(2026, 11, 17, 23, 0).toISOString(), now)).toBe('어제');
    expect(formatActivity(new Date(2026, 2, 2, 10, 0).toISOString(), now)).toBe('3월 2일');
    expect(formatActivity(new Date(2025, 11, 31, 10, 0).toISOString(), now)).toBe('2025. 12. 31.');
  });

  it('shows an empty state when there are no rooms', async () => {
    const api = { ...createMockRoomApi(), listRooms: async () => [] };
    renderAt('/', api);
    expect(await screen.findByText('아직 채팅방이 없어요')).toBeInTheDocument();
  });
});

describe('ChatListPage with the room server (US1.2)', () => {
  const rows = () =>
    screen.getAllByRole('listitem').map((li) => li.querySelector('.truncate')?.textContent);

  it('lists only my rooms, most recent first, with real counts and no made-up AI count', async () => {
    const server = FakeChatServer.withRooms();
    server.post(users.b.id, 'r_both', '공통 방 글');
    renderLive(server, users.a, '/');
    await screen.findByRole('link', { name: /같이 쓰는 방/ });
    expect(rows()).toEqual(['같이 쓰는 방', '가온 혼자']);
    expect(screen.queryByText(/나래 혼자/)).not.toBeInTheDocument();
    const shared = screen.getByRole('link', { name: /같이 쓰는 방/ });
    expect(shared).toHaveAttribute('aria-label', '같이 쓰는 방, 멤버 2명');
    expect(shared).not.toHaveTextContent('AI');
    expect(shared).toHaveTextContent('공통 방 글');
    expect(within(shared).getByRole('time')).toHaveAttribute(
      'datetime',
      server.messages[0]?.created_at,
    );
    const empty = screen.getByRole('link', { name: /가온 혼자/ });
    expect(empty.querySelector('time')).toBeNull();
    expect(empty).toHaveTextContent(/^가온 혼자1$/);
    expect(empty.querySelector('.felt-person-avatar')).toBeInTheDocument();
    expect(empty).toHaveAttribute('aria-label', '가온 혼자, 멤버 1명');
  });

  it('reorders and updates the preview when a message arrives, also during a read', async () => {
    const server = FakeChatServer.withRooms();
    server.post(users.b.id, 'r_both', '처음');
    const { socket } = renderLive(server, users.a, '/');
    await screen.findByRole('link', { name: /같이 쓰는 방/ });
    await waitFor(() => expect(socket.joined.size).toBe(2));

    // Arrives while the list is being read again: the newer read wins.
    const hold = deferred();
    server.intercept = (call) => (call.op === 'listRooms' ? hold.promise : undefined);
    act(() => {
      server.post(users.a.id, 'r_a', '혼자 쓴 글');
    });
    server.intercept = () => {};
    act(() => {
      server.post(users.a.id, 'r_a', '두 번째 글');
    });
    hold.resolve();
    await waitFor(() => expect(rows()).toEqual(['가온 혼자', '같이 쓰는 방']));
    expect(screen.getByRole('link', { name: /가온 혼자/ })).toHaveTextContent('두 번째 글');
  });
});

describe('ChatListPage Stitch design (spec 034 US2)', () => {
  it('shows other members in the room preview and keeps the header actions', async () => {
    renderAt('/');
    const heading = screen.getByRole('heading', { name: '채팅' });
    expect(heading).toHaveClass('font-title', 'text-title');
    expect(screen.getByRole('button', { name: '방 만들기' })).toHaveClass('size-12');
    expect(screen.getByRole('button', { name: '초대 코드로 참여' })).toHaveClass('size-12');
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
    expect(screen.queryByPlaceholderText(/검색/)).not.toBeInTheDocument();
    const link = await screen.findByRole('link', { name: /대학 동기/ });
    expect(link.querySelector('[aria-hidden]')).toHaveClass('size-12');
    expect(within(link).getByText('대학 동기')).toHaveClass('font-semibold', 'text-base');
    const avatar = link.querySelector('[aria-hidden]') as HTMLElement;
    const people = [...avatar.querySelectorAll('.felt-person-avatar')];
    // 준호·서연·하은 tones; 민지 (tone 1, the viewer) stays out of the preview.
    expect(people.map((p) => p.className.match(/bg-person-(\d)/)?.[1])).toEqual(['2', '3', '4']);
    const tabs = within(screen.getByRole('navigation', { name: '주 메뉴' }));
    expect(tabs.getAllByRole('link').map((a) => a.getAttribute('aria-label'))).toEqual([
      '채팅',
      '내 AI',
      '내 정보',
    ]);
    for (const tab of tabs.getAllByRole('link')) {
      expect(tab).toHaveClass('felt-tab');
      expect(tab.textContent).toBe('');
      expect(tab.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    }
    expect(tabs.getByRole('link', { name: '채팅' })).toHaveAttribute('aria-current', 'page');
    expect(link.closest('li')).toHaveClass('room-list-item');
  });
});
