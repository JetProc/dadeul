import { RoomMembersChangedEvent } from '@dadeul/room-protocol';
import { act, screen, waitFor } from '@testing-library/react';
import { queryKeys } from '../api';
import type { RoomAiAccess } from '../api/agents';
import * as agents from '../api/agents';
import { deferred, FakeChatServer, users } from '../test/chat-socket';
import { mockApi } from '../test/fetch-mock';
import { renderLive } from '../test/render-live';

it('updates the member count when someone leaves while the room is open (N11)', async () => {
  const server = FakeChatServer.withRooms();
  const live = renderLive(server, users.a, '/rooms/r_both');
  await screen.findByText('아직 대화가 없어요');
  await waitFor(() => expect(live.socket.joined.has('r_both')).toBe(true));
  expect(screen.getByRole('button', { name: /참가자 목록 열기, 2명/ })).toBeInTheDocument();
  server.leave(users.b.id, 'r_both');
  act(() => live.socket.emitServer(RoomMembersChangedEvent, { room_id: 'r_both' }));
  expect(await screen.findByRole('button', { name: /참가자 목록 열기, 1명/ })).toBeInTheDocument();
});

it('removes both hints on entry, room change or the first message (058)', async () => {
  const server = FakeChatServer.withRooms();
  mockApi({
    'GET /auth/me': () => ({ status: 200, body: { ...users.a, aiGate: { connected: true } } }),
    'GET /rooms/r_a/ai-access': () => ({ status: 200, body: { room_id: 'r_a', allowed: false } }),
  });
  const live = renderLive(server, users.a, '/rooms/r_a');
  await screen.findByText(/꺼져 있어요/);
  await act(() => live.router.navigate('/rooms/r_both'));
  await screen.findByText('첫 메시지를 보내 보세요.');
  expect(screen.queryByText(/초대하기|꺼져 있어요/)).toBeNull();
  await act(() => live.router.navigate('/rooms/r_a'));
  await screen.findByText(/꺼져 있어요/);
  server.addRoom('r_a', '둘', [users.a.id, users.b.id]);
  act(() => live.socket.emitServer(RoomMembersChangedEvent, { room_id: 'r_a' }));
  await screen.findByText('첫 메시지를 보내 보세요.');
  server.leave(users.b.id, 'r_a');
  act(() => live.socket.emitServer(RoomMembersChangedEvent, { room_id: 'r_a' }));
  await screen.findByText(/꺼져 있어요/);
  act(() => {
    server.post(users.a.id, 'r_a', '안녕');
  });
  await screen.findByText('안녕');
  expect(screen.queryByText(/초대하기|꺼져 있어요/)).toBeNull();
});

it('isolates cached and late permissions across accounts in the same room (058)', async () => {
  const server = FakeChatServer.withRooms();
  mockApi({
    'GET /auth/me': () => ({ status: 200, body: { ...users.a, aiGate: { connected: true } } }),
  });
  const late = deferred<RoomAiAccess>();
  const next = deferred<RoomAiAccess>();
  const fetchAccess = vi
    .spyOn(agents, 'fetchRoomAiAccess')
    .mockResolvedValueOnce({ room_id: 'r_a', allowed: false })
    .mockReturnValueOnce(late.promise)
    .mockReturnValueOnce(next.promise);
  const { api, queryClient } = renderLive(server, users.a, '/rooms/r_a');
  await screen.findByText(/꺼져 있어요/);
  act(() => {
    void queryClient.invalidateQueries({ queryKey: agents.roomAiAccessKey('r_a') });
  });
  await waitFor(() => expect(fetchAccess).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(screen.queryByText(/꺼져 있어요/)).toBeNull());
  act(() => {
    queryClient.setQueryData(['auth', 'me'], { ...users.b, aiGate: { connected: true } });
    queryClient.setQueryData(queryKeys.currentUser(api.scope), { id: users.b.id, name: '나래' });
    queryClient.setQueryData(queryKeys.room(api.scope, 'r_a'), {
      id: 'r_a',
      name: '다른 계정',
      members: [{ id: users.b.id, name: '나래', tone: 1 }],
    });
  });
  await waitFor(() => expect(fetchAccess).toHaveBeenCalledTimes(3));
  expect(screen.queryByText(/꺼져 있어요/)).toBeNull();
  await act(async () => {
    next.resolve({ room_id: 'r_a', allowed: true });
    await next.promise;
  });
  await act(async () => {
    late.resolve({ room_id: 'r_a', allowed: false });
    await late.promise;
  });
  await waitFor(() => expect(queryClient.isFetching()).toBe(0));
  expect(screen.getByText(/채팅방 메뉴에서 ‘초대하기’/)).not.toHaveTextContent(/꺼져 있어요/);
  fetchAccess.mockRestore();
});
