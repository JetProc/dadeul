import { fireEvent, screen, waitFor } from '@testing-library/react';
import { createMockRoomApi } from '../api';
import { mockApi } from '../test/fetch-mock';
import { renderAt } from '../test/render-chat';

const disconnected = {
  id: 'u_minji',
  displayName: '민지',
  email: null,
  aiGate: { connected: false, activeGrantCount: 0 },
};
const connected = { ...disconnected, aiGate: { connected: true, activeGrantCount: 1 } };

describe('read-only room UX (spec 046 US4.1/US4.7)', () => {
  it('keeps reads, leaving and safe controls while blocking writes with an accessible reason', async () => {
    mockApi({ 'GET /auth/me': () => ({ status: 200, body: disconnected }) });
    const api = createMockRoomApi();
    renderAt('/rooms/r_classmates', api);
    expect(await screen.findByRole('heading', { name: '대학 동기' })).toBeInTheDocument();
    expect(await screen.findByText('AI 연결이 끊겨 지금은 읽기만 할 수 있어요.')).toBeVisible();
    expect(screen.getByRole('link', { name: '다시 연결하기' })).toHaveAttribute(
      'href',
      '/settings/agents/connect',
    );
    const input = screen.getByRole('textbox', { name: '메시지 입력' });
    expect(input).toHaveAttribute('readonly');
    expect(screen.getByRole('button', { name: '보내기' })).toBeDisabled();
    // Scheduling starts in conversation; there is no separate 약속 잡기 button to disable.
    expect(screen.queryByRole('button', { name: '약속 잡기' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '멘션' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '채팅방 메뉴' })).toBeEnabled();
    fireEvent.pointerDown(screen.getByRole('button', { name: '채팅방 메뉴' }), {
      button: 0,
      ctrlKey: false,
    });
    expect(screen.getByRole('menuitem', { name: '나가기' })).toBeEnabled();
  });
});

it('releases read-only on refetch without resending a saved draft automatically', async () => {
  let online = true;
  mockApi({
    'GET /auth/me': () => ({ status: 200, body: online ? connected : disconnected }),
  });
  const api = createMockRoomApi();
  const send = vi.spyOn(api, 'sendMessage');
  renderAt('/rooms/r_classmates', api);
  const input = await screen.findByRole('textbox', { name: '메시지 입력' });
  fireEvent.change(input, { target: { value: '다시 연결되면 보낼 초안' } });
  online = false;
  fireEvent(window, new Event('focus'));
  expect(await screen.findByText('AI 연결이 끊겨 지금은 읽기만 할 수 있어요.')).toBeVisible();
  expect(input).toHaveValue('다시 연결되면 보낼 초안');
  expect(send).not.toHaveBeenCalled();

  online = true;
  fireEvent(window, new Event('focus'));
  await waitFor(() =>
    expect(
      screen.queryByText('AI 연결이 끊겨 지금은 읽기만 할 수 있어요.'),
    ).not.toBeInTheDocument(),
  );
  expect(send).not.toHaveBeenCalled();
  expect(input).toHaveValue('다시 연결되면 보낼 초안');
  fireEvent.click(screen.getByRole('button', { name: '보내기' }));
  await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
});

it('exempts the server-listed 044 designated review room from read-only lock only', async () => {
  const review = {
    id: 'u_review',
    displayName: '심사',
    email: null,
    aiGate: { connected: false, activeGrantCount: 0 },
    reviewExemptRoomIds: ['r_classmates'],
  };
  mockApi({ 'GET /auth/me': () => ({ status: 200, body: review }) });
  const api = createMockRoomApi();
  const send = vi.spyOn(api, 'sendMessage');
  renderAt('/rooms/r_classmates', api);
  expect(await screen.findByRole('heading', { name: '대학 동기' })).toBeInTheDocument();
  expect(screen.queryByText('AI 연결이 끊겨 지금은 읽기만 할 수 있어요.')).not.toBeInTheDocument();
  const input = screen.getByRole('textbox', { name: '메시지 입력' });
  expect(input).not.toHaveAttribute('readonly');
  fireEvent.change(input, { target: { value: '심사 메시지' } });
  fireEvent.click(screen.getByRole('button', { name: '보내기' }));
  await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
});

it('does not suggest inviting or changing permissions in a read-only solo room (058)', async () => {
  const requests = mockApi({ 'GET /auth/me': () => ({ status: 200, body: disconnected }) });
  const api = createMockRoomApi();
  const room = await api.createRoom('혼자');
  renderAt(`/rooms/${room.id}`, api);
  await screen.findByText('AI 연결이 끊겨 지금은 읽기만 할 수 있어요.');
  expect(await screen.findByText('첫 메시지를 보내 보세요.')).toBeVisible();
  expect(requests.mock.calls.some(([url]) => String(url).endsWith('/ai-access'))).toBe(false);
});
