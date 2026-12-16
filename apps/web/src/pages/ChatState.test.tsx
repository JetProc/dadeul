import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { ApiError } from '../api/http';
import { deferred, FakeChatServer, users } from '../test/chat-socket';
import { renderLive } from '../test/render-live';

const fail503 = () => {
  throw new ApiError(503, 'Service Unavailable');
};

describe('loading, empty and failure states (US1.4)', () => {
  it('room list: loading, then a retryable failure, then rooms; never mock data', async () => {
    const server = FakeChatServer.withRooms();
    const hold = deferred();
    server.intercept = (call) => (call.op === 'listRooms' ? hold.promise : undefined);
    renderLive(server, users.a, '/');
    expect(await screen.findByText('채팅방을 불러오는 중이에요')).toBeInTheDocument();
    expect(screen.queryByText('아직 채팅방이 없어요')).not.toBeInTheDocument();

    server.intercept = fail503;
    hold.reject(new ApiError(503, 'Service Unavailable'));
    expect(await screen.findByText('채팅방을 불러오지 못했어요')).toBeInTheDocument();
    expect(screen.queryByText('아직 채팅방이 없어요')).not.toBeInTheDocument();
    expect(screen.queryByText('대학 동기')).not.toBeInTheDocument();

    server.intercept = () => {};
    fireEvent.click(screen.getByRole('button', { name: '다시 시도' }));
    expect(await screen.findByRole('link', { name: /같이 쓰는 방/ })).toBeInTheDocument();
  });

  it('room list: the empty state only after a successful empty read', async () => {
    const server = new FakeChatServer();
    renderLive(server, users.a, '/');
    expect(await screen.findByText('아직 채팅방이 없어요')).toBeInTheDocument();
  });

  it('history: loading, a failure that a live message does not hide, retry, empty room', async () => {
    const server = FakeChatServer.withRooms();
    const hold = deferred();
    server.intercept = (call) => (call.op === 'listMessages' ? hold.promise : undefined);
    const { socket } = renderLive(server, users.a, '/rooms/r_both');
    expect(await screen.findByText('대화를 불러오는 중이에요')).toBeInTheDocument();
    await waitFor(() => expect(socket.joined.has('r_both')).toBe(true));

    act(() => {
      server.post(users.b.id, 'r_both', '먼저 온 글');
    });
    hold.reject(new ApiError(503, 'Service Unavailable'));
    expect(await screen.findByText('대화를 불러오지 못했어요')).toBeInTheDocument();
    expect(screen.queryByText('먼저 온 글')).not.toBeInTheDocument();
    expect(screen.queryByText('아직 대화가 없어요')).not.toBeInTheDocument();

    server.intercept = () => {};
    fireEvent.click(screen.getByRole('button', { name: '다시 시도' }));
    expect(await screen.findByText('먼저 온 글')).toBeInTheDocument();
  });

  it('history: an empty room says so after the read succeeds', async () => {
    const server = FakeChatServer.withRooms();
    renderLive(server, users.a, '/rooms/r_a');
    expect(await screen.findByText('아직 대화가 없어요')).toBeInTheDocument();
  });
});

describe('rooms the user cannot open (US1.5)', () => {
  it.each([
    ['a room that does not exist', '/rooms/nope'],
    ['a room the user is not in', '/rooms/r_b'],
  ])('shows the same notice for %s, with no messages or input', async (_name, path) => {
    const server = FakeChatServer.withRooms();
    server.post(users.b.id, 'r_b', '남의 방 글');
    const { router } = renderLive(server, users.a, path);
    expect(await screen.findByText('채팅방을 찾을 수 없어요')).toBeInTheDocument();
    expect(screen.getByText('없는 방이거나 참여하지 않은 방이에요.')).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.queryByRole('log')).not.toBeInTheDocument();
    expect(screen.queryByText('남의 방 글')).not.toBeInTheDocument();
    expect(server.calls.some((c) => c.op === 'listMessages' && c.roomId !== 'r_a')).toBe(false);

    fireEvent.click(screen.getByRole('link', { name: '채팅 목록으로' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
  });
});
