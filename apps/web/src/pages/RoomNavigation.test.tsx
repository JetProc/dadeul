import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { queryKeys } from '../api';
import { FakeChatServer, users } from '../test/chat-socket';
import { renderLive } from '../test/render-live';

describe('moving between rooms (US3.1)', () => {
  it('keeps membership, drops the previous room, and receives once after coming back', async () => {
    const server = FakeChatServer.withRooms();
    server.post(users.b.id, 'r_both', '공통 방 글');
    const { socket, router, api, queryClient } = renderLive(server, users.a, '/rooms/r_both');
    await screen.findByText('공통 방 글');
    await waitFor(() => expect(socket.joined.size).toBe(2));
    // One listener for the room list, one for the open room.
    expect(socket.listenerCount('message.new')).toBe(2);

    fireEvent.change(screen.getByRole('textbox'), { target: { value: '공통 방 초안' } });
    socket.ackMode = 'hold';
    fireEvent.submit(screen.getByRole('textbox'));
    expect(socket.sends).toBe(1);

    await act(() => router.navigate('/rooms/r_a'));
    await screen.findByRole('heading', { name: '가온 혼자' });
    expect(screen.getByRole('textbox')).toHaveValue('');
    expect(screen.queryByText('공통 방 글')).not.toBeInTheDocument();
    expect(socket.listenerCount('message.new')).toBe(2);
    expect(queryClient.getQueryData(queryKeys.room(api.scope, 'r_both'))).toBeUndefined();

    // The late ack and live message for the old room do not reach this screen.
    act(() => socket.held[0]?.());
    await new Promise((r) => setTimeout(r, 10));
    expect(screen.queryByText('공통 방 초안')).not.toBeInTheDocument();
    expect(screen.getByRole('textbox')).toHaveValue('');

    await act(() => router.navigate(-1));
    await screen.findByText('공통 방 초안');
    act(() => {
      server.post(users.b.id, 'r_both', '돌아온 뒤 글');
    });
    await screen.findByText('돌아온 뒤 글');
    expect(screen.getAllByText('돌아온 뒤 글')).toHaveLength(1);
    expect(screen.getAllByText('공통 방 초안')).toHaveLength(1);
    expect(server.calls.some((c) => c.op === 'leaveRoom')).toBe(false);
    expect(server.isMember(users.a.id, 'r_both')).toBe(true);
  });
});
