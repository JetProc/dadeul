import { RoomMembersChangedEvent } from '@dadeul/room-protocol';
import { act, screen, waitFor } from '@testing-library/react';
import { FakeChatServer, users } from '../test/chat-socket';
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
