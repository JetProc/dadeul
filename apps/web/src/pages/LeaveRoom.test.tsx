import { focusManager } from '@tanstack/react-query';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { queryKeys } from '../api';
import { ApiError } from '../api/http';
import { FakeChatServer, users } from '../test/chat-socket';
import { renderLive } from '../test/render-live';

async function inRoom(roomId = 'r_both') {
  const server = FakeChatServer.withRooms();
  server.post(users.b.id, 'r_both', '공통 방 글');
  const live = renderLive(server, users.a, `/rooms/${roomId}`);
  await screen.findByRole('heading', { name: '같이 쓰는 방' });
  await screen.findByText('공통 방 글');
  await waitFor(() => expect(live.socket.joined.size).toBe(2));
  return { server, ...live };
}

function leaveButton() {
  if (!screen.queryByRole('menu', { name: '채팅방 메뉴' }))
    fireEvent.pointerDown(screen.getByRole('button', { name: '채팅방 메뉴' }), {
      button: 0,
      ctrlKey: false,
    });
  return screen.getByRole('menuitem', { name: '나가기' });
}
const confirm = () =>
  fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: '나가기' }));

afterEach(() => focusManager.setFocused(undefined));

describe('leaving a room (US3.2)', () => {
  it('leaves after confirmation, returns to the list and the room stays gone', async () => {
    const { server, router, api, queryClient } = await inRoom();
    fireEvent.click(leaveButton());
    confirm();
    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
    expect(server.isMember(users.a.id, 'r_both')).toBe(false);
    await screen.findByRole('link', { name: /가온 혼자/ });
    expect(screen.queryByRole('link', { name: /같이 쓰는 방/ })).not.toBeInTheDocument();
    expect(queryClient.getQueryData(queryKeys.room(api.scope, 'r_both'))).toBeUndefined();

    // Later activity in that room does not bring it back.
    act(() => {
      server.post(users.b.id, 'r_both', '떠난 뒤 글');
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByRole('link', { name: /같이 쓰는 방/ })).not.toBeInTheDocument();
    expect(screen.queryByText('떠난 뒤 글')).not.toBeInTheDocument();
  });

  it('notices a leave on another device when the screen comes back into view', async () => {
    const { server, api, queryClient } = await inRoom();
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '버려질 초안' } });
    server.leave(users.a.id, 'r_both');
    act(() => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
    });
    expect(await screen.findByText('채팅방을 찾을 수 없어요')).toBeInTheDocument();
    expect(screen.queryByText('공통 방 글')).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(queryClient.getQueryData(queryKeys.room(api.scope, 'r_both'))).toBeUndefined();
    const list = queryClient.getQueryData<{ id: string }[]>(queryKeys.rooms(api.scope)) ?? [];
    expect(list.map((r) => r.id)).not.toContain('r_both');
  });

  it('notices it on reconnect too, and a late message does not restore anything', async () => {
    const { server, socket } = await inRoom();
    act(() => socket.drop());
    server.leave(users.a.id, 'r_both');
    act(() => socket.restore());
    expect(await screen.findByText('채팅방을 찾을 수 없어요')).toBeInTheDocument();
    act(() => {
      server.post(users.b.id, 'r_both', '늦은 글');
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByText('늦은 글')).not.toBeInTheDocument();
  });

  it('treats a refused send (forbidden) as lost access and drops the draft', async () => {
    const { server } = await inRoom();
    server.leave(users.a.id, 'r_both');
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '초안' } });
    fireEvent.submit(screen.getByRole('textbox'));
    expect(await screen.findByText('채팅방을 찾을 수 없어요')).toBeInTheDocument();
    expect(screen.queryByDisplayValue('초안')).not.toBeInTheDocument();
  });

  it('treats not_found on leave as already left', async () => {
    const { server, router } = await inRoom();
    server.intercept = (call) => {
      if (call.op === 'leaveRoom') throw new ApiError(404, 'Not Found');
    };
    fireEvent.click(leaveButton());
    confirm();
    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
  });
});

describe('cancelling or failing to leave (US3.3)', () => {
  it('cancel sends nothing and keeps the room', async () => {
    const { server } = await inRoom();
    fireEvent.click(leaveButton());
    fireEvent.click(screen.getByRole('button', { name: '취소' }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(server.calls.some((c) => c.op === 'leaveRoom')).toBe(false);
    expect(screen.getByText('공통 방 글')).toBeInTheDocument();
  });

  it('after a failure, rechecks and allows a retry only while still a member', async () => {
    const { server, router } = await inRoom();
    server.intercept = (call) => {
      if (call.op === 'leaveRoom') throw new ApiError(503, 'Service Unavailable');
    };
    fireEvent.click(leaveButton());
    confirm();
    expect(await screen.findByText(/아직 이 방에 있어요/)).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/rooms/r_both');
    expect(server.calls.filter((c) => c.op === 'getRoom').length).toBeGreaterThanOrEqual(2);

    server.intercept = () => {};
    fireEvent.click(leaveButton());
    confirm();
    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
    expect(server.isMember(users.a.id, 'r_both')).toBe(false);
  });

  it('after an unknown result where the leave did happen, blocks access instead of a retry', async () => {
    const { server } = await inRoom();
    server.intercept = (call) => {
      if (call.op === 'leaveRoom') {
        server.leave(users.a.id, 'r_both');
        throw new Error('network');
      }
    };
    fireEvent.click(leaveButton());
    confirm();
    expect(await screen.findByText('채팅방을 찾을 수 없어요')).toBeInTheDocument();
    expect(screen.queryByText('공통 방 글')).not.toBeInTheDocument();
  });

  it('hides the room while the membership check itself fails', async () => {
    const { server } = await inRoom();
    server.intercept = (call) => {
      if (call.op === 'leaveRoom' || call.op === 'getRoom') throw new Error('network');
    };
    fireEvent.click(leaveButton());
    confirm();
    expect(await screen.findByText('나가기 결과를 확인하지 못했어요')).toBeInTheDocument();
    expect(screen.queryByText('공통 방 글')).not.toBeInTheDocument();
    server.intercept = () => {};
    fireEvent.click(screen.getByRole('button', { name: '다시 확인' }));
    expect(await screen.findByText(/아직 이 방에 있어요/)).toBeInTheDocument();
  });
});
