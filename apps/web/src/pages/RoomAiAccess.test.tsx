import { fireEvent, screen, waitFor } from '@testing-library/react';
import { FakeChatServer, users } from '../test/chat-socket';
import { mockApi } from '../test/fetch-mock';
import { renderAt } from '../test/render';
import { renderLive } from '../test/render-live';

const privacy = {
  scope: 'schedule_signals',
  levels: { time: 'availability', location: 'station', food: 'none', budget: 'none' },
  canChangePolicy: true,
  fullRoomForbidden: false,
};
const connectedMe = {
  id: 'u1',
  displayName: '민지',
  email: null,
  aiGate: { connected: true, activeGrantCount: 1 },
};
const disconnectedMe = {
  ...connectedMe,
  aiGate: { connected: false, activeGrantCount: 0 },
};
const room = { id: 'r1', name: '가족 모임' };

function setup(
  me: object,
  initialAllowed: boolean,
  extra: Record<string, (body: unknown) => { status: number; body?: unknown }> = {},
) {
  let allowed = initialAllowed;
  return mockApi({
    'GET /auth/me': () => ({ status: 200, body: me }),
    'GET /agent-connections': () => ({ status: 200, body: [] }),
    'GET /rooms': () => ({ status: 200, body: [room] }),
    'GET /rooms/r1/privacy': () => ({ status: 200, body: privacy }),
    'GET /rooms/r1/ai-access': () => ({
      status: 200,
      body: { room_id: 'r1', allowed },
    }),
    'PUT /rooms/r1/ai-access': (body) => {
      allowed = (body as { allowed: boolean }).allowed;
      return { status: 200, body: { room_id: 'r1', allowed } };
    },
    ...extra,
  });
}

describe('per-room AI access (spec 046 US2.8)', () => {
  it('loads the room state and toggles only that room with allowed true/false', async () => {
    const fetch = setup(connectedMe, false);
    renderAt('/rooms/r1/privacy');
    const checkbox = await screen.findByRole('checkbox', { name: '이 방에서 내 AI 허용' });
    expect(checkbox).not.toBeChecked();
    fireEvent.click(checkbox);
    await waitFor(() => expect(checkbox).toBeChecked());
    const put = fetch.mock.calls.find(
      ([url, init]) => String(url).endsWith('/rooms/r1/ai-access') && init?.method === 'PUT',
    );
    expect(JSON.parse(String(put?.[1]?.body))).toEqual({ allowed: true });
    fireEvent.click(checkbox);
    await waitFor(() => expect(checkbox).not.toBeChecked());
    expect(
      fetch.mock.calls.filter(
        ([url, init]) => String(url).endsWith('/rooms/r1/ai-access') && init?.method === 'PUT',
      ).length,
    ).toBe(2);
    expect(
      fetch.mock.calls.some(
        ([url, init]) =>
          String(url).includes('/ai-access') &&
          !String(url).includes('/rooms/r1/') &&
          init?.method === 'PUT',
      ),
    ).toBe(false);
  });

  it('when disconnected allows turning the room AI off but blocks turning it on with a reconnect link', async () => {
    const fetch = setup(disconnectedMe, false);
    renderAt('/rooms/r1/privacy');
    expect(await screen.findByText('AI 연결이 끊겨 지금은 읽기만 할 수 있어요.')).toBeVisible();
    const blocked = await screen.findByRole('checkbox', { name: '이 방에서 내 AI 허용' });
    expect(blocked).toBeDisabled();
    expect(blocked).not.toBeChecked();
    expect(
      screen.getByText('AI 연결이 끊겨 지금은 허용을 끌 수만 있어요. 다시 연결한 뒤 켤 수 있어요.'),
    ).toBeVisible();
    expect(screen.getByRole('link', { name: '다시 연결하기' })).toHaveAttribute(
      'href',
      '/settings/agents/connect',
    );
    expect(
      fetch.mock.calls.some(
        ([url, init]) => String(url).endsWith('/ai-access') && init?.method === 'PUT',
      ),
    ).toBe(false);
  });

  it('when disconnected allows turning an already-allowed room off', async () => {
    const fetch = setup(disconnectedMe, true);
    renderAt('/rooms/r1/privacy');
    const checkbox = await screen.findByRole('checkbox', { name: '이 방에서 내 AI 허용' });
    expect(checkbox).toBeEnabled();
    expect(checkbox).toBeChecked();
    fireEvent.click(checkbox);
    await waitFor(() => expect(checkbox).not.toBeChecked());
    const put = fetch.mock.calls.find(
      ([url, init]) => String(url).endsWith('/rooms/r1/ai-access') && init?.method === 'PUT',
    );
    expect(JSON.parse(String(put?.[1]?.body))).toEqual({ allowed: false });
  });
});

describe('questions from before access came back (spec 063 US2.6)', () => {
  it('says earlier questions are neither answered nor read', async () => {
    setup(connectedMe, true);
    renderAt('/rooms/r1/privacy');
    expect(
      await screen.findByText(
        '끄면 기다리던 질문은 끝나요. 다시 켜면 그때부터 온 질문만 받고, 이전 질문은 AI가 읽지도 않아요.',
      ),
    ).toBeVisible();
  });

  it('hides the handoff only on mentions up to that time', async () => {
    const server = FakeChatServer.withRooms();
    const mention = (text: string) => {
      const message = server.post(users.b.id, 'r_both', text);
      message.mentions = [users.a.id];
      return message;
    };
    const before = mention('끄기 전 질문');
    const after = mention('다시 켠 뒤 질문');
    before.created_at = '2027-01-01T03:00:00.000Z';
    after.created_at = '2027-01-01T03:00:00.001Z';
    let from: string | null = before.created_at;
    server.stubFetch(() => users.a.id, {
      'GET /agent-connections': () => ({ status: 200, body: [{ id: 'c1', provider: 'claude' }] }),
      'GET /rooms/r_both/ai-access': () => ({
        status: 200,
        body: { room_id: 'r_both', allowed: true, questions_from: from },
      }),
    });
    const { unmount } = renderLive(server, users.a, '/rooms/r_both');
    const link = await screen.findByRole('link', { name: '내 AI에게 맡기기' });
    expect(
      screen.getByText('다시 켠 뒤 질문').compareDocumentPosition(link) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(screen.getAllByText('나를 멘션한 메시지예요.')).toHaveLength(1);
    unmount();
    from = null;
    renderLive(server, users.a, '/rooms/r_both');
    expect(await screen.findAllByRole('link', { name: '내 AI에게 맡기기' })).toHaveLength(2);
  });
});
