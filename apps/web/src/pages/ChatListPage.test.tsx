import { act, screen, waitFor, within } from '@testing-library/react';
import { createMockRoomApi } from '../api';
import { deferred, FakeChatServer, users } from '../test/chat-socket';
import { renderAt } from '../test/render-chat';
import { renderLive } from '../test/render-live';

describe('ChatListPage', () => {
  it('lists rooms with member counts, last message and a link into the room', async () => {
    renderAt('/');
    expect(screen.getByRole('heading', { name: '채팅' })).toBeInTheDocument();
    const tabs = within(screen.getByRole('navigation', { name: '주 메뉴' }));
    expect(tabs.getByRole('link', { name: '채팅' })).toHaveAttribute('aria-current', 'page');
    expect(tabs.getByRole('link', { name: '내 AI 연결' })).toHaveAttribute(
      'href',
      '/settings/agents',
    );
    expect(tabs.getByRole('link', { name: '계정' })).toHaveAttribute('href', '/settings/account');
    const link = await screen.findByRole('link', { name: /대학 동기/ });
    expect(link).toHaveAttribute('href', '/rooms/r_classmates');
    expect(link).toHaveTextContent('멤버 4명 · AI 4개');
    expect(link).toHaveTextContent('다음 주 저녁 후보');
    expect(screen.getByRole('link', { name: /등산 모임/ })).toHaveTextContent('물 챙겨 와');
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
    expect(shared).toHaveTextContent('멤버 2명');
    expect(shared).not.toHaveTextContent('AI');
    expect(shared).toHaveTextContent('공통 방 글');
    expect(within(shared).getByRole('time')).toHaveAttribute(
      'datetime',
      server.messages[0]?.created_at,
    );
    const empty = screen.getByRole('link', { name: /가온 혼자/ });
    expect(empty.querySelector('time')).toBeNull();
    expect(empty).toHaveTextContent(/^가가온 혼자멤버 1명$/);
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
