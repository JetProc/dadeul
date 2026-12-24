import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AiTextRow } from '../../components/MessageRow';
import { FakeChatServer, users } from '../../test/chat-socket';
import { mockApi } from '../../test/fetch-mock';
import { renderLive } from '../../test/render-live';
import type { OneTimeShare } from './use-one-time-shares';

const PATH = '/rooms/r_both/one-time-shares';
const NOTICE = '지금은 바로 답할 수 없어요.';
const DRAFT = '매운 음식은 못 먹어요.';

/** b asks a; a's private card has the answer. Everything is synthetic. */
function room({ shares = 1, connected = true }: { shares?: number; connected?: boolean } = {}) {
  const server = FakeChatServer.withRooms();
  const question = server.post(users.b.id, 'r_both', '못 먹는 거 있어?');
  server.post(null, 'r_both', NOTICE, 'system');
  const share: OneTimeShare = {
    id: 'share-1',
    source_message_id: question.id,
    text: DRAFT,
    withheld: ['food_like'],
    audience: 2,
    membership_version: 4,
    expires_at: '2026-12-24T10:00:00.000Z',
  };
  const state = { shares: shares ? [share] : [], send: 200, reason: '', put: 200 };
  const sent: unknown[] = [];
  const fetch = mockApi({
    'GET /auth/me': () => ({
      status: 200,
      body: {
        id: users.a.id,
        displayName: users.a.displayName,
        aiGate: { connected, activeGrantCount: connected ? 1 : 0 },
      },
    }),
    [`GET ${PATH}`]: () => ({ status: 200, body: { shares: state.shares } }),
    [`PUT ${PATH}/share-1`]: (body) => {
      sent.push(['put', body]);
      if (state.put !== 200)
        return { status: state.put, body: { reason: state.reason, message: 'Conflict' } };
      const next = { ...share, ...(body as { text: string }), withheld: [] };
      state.shares = [next];
      return { status: 200, body: next };
    },
    [`POST ${PATH}/share-1/send`]: (body) => {
      sent.push(['send', body]);
      if (state.send !== 200)
        return { status: state.send, body: { reason: state.reason, message: 'Conflict' } };
      state.shares = [];
      return { status: 200, body: {} };
    },
    [`DELETE ${PATH}/share-1`]: () => {
      sent.push(['delete']);
      state.shares = [];
      return { status: 204 };
    },
  });
  const reads = () =>
    fetch.mock.calls.filter(
      ([url, init]) => new URL(String(url)).pathname === PATH && (init?.method ?? 'GET') === 'GET',
    ).length;
  return { server, share, state, sent, reads };
}
const card = () => screen.findByRole('region', { name: /이번만 답할까요/ });
const button = (name: string) => screen.getByRole('button', { name });

describe('one-time share card (spec 055)', () => {
  it('US1.2 shows me the sentence, what it leaves out and how many people get it', async () => {
    const { server } = room();
    renderLive(server, users.a, '/rooms/r_both');
    const mine = within(await card());
    expect(mine.getByText('나에게만 보여요')).toBeVisible();
    expect(mine.getByRole('heading')).toHaveTextContent('다른 2명에게');
    expect(mine.getByText(DRAFT)).toBeVisible();
    expect(mine.getByText('좋아하는 음식')).toBeVisible();
    expect(mine.getByText(/이 방 사람들만 읽고 AI는 읽지 않아요/)).toBeVisible();
    for (const name of ['이번만 보내기', '고치기', '안 보내기'])
      expect(mine.getByRole('button', { name })).toHaveClass('min-h-12', 'rounded-action');
    expect(screen.getByText(NOTICE)).toBeVisible();
  });

  it('US1.5 shows another member only the fixed notice', async () => {
    const { server } = room({ shares: 0 });
    renderLive(server, users.b, '/rooms/r_both');
    expect(await screen.findByText(NOTICE)).toBeVisible();
    expect(screen.queryByText(/나에게만 보여요|이번만/)).toBeNull();
  });

  it('US1.2 reads again only when the server signals this room', async () => {
    const { server, state, share, reads } = room({ shares: 0 });
    const { socket } = renderLive(server, users.a, '/rooms/r_both');
    expect(await screen.findByText(NOTICE)).toBeVisible();
    await waitFor(() => expect(reads()).toBeGreaterThan(0));
    await new Promise((resolve) => setTimeout(resolve, 20));
    const before = reads();
    state.shares = [share];
    socket.emitServer('one_time_share.changed', { room_id: 'r_other' });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(reads()).toBe(before);
    socket.emitServer('one_time_share.changed', { room_id: 'r_both' });
    expect(await card()).toBeVisible();
  });

  it('US2.1 sends the sentence on screen once, however often I tap', async () => {
    const { server, sent } = room();
    renderLive(server, users.a, '/rooms/r_both');
    await card();
    fireEvent.click(button('이번만 보내기'));
    fireEvent.click(button('이번만 보내기'));
    expect(await screen.findByText('확인한 문장을 한 번 보냈어요.')).toBeVisible();
    expect(sent).toEqual([['send', { text: DRAFT, membership_version: 4 }]]);
    expect(screen.queryByRole('region', { name: /이번만 답할까요/ })).toBeNull();
  });

  it('US2.1 tells everyone the owner confirmed a sent sentence', () => {
    const message = {
      kind: 'text',
      id: 'm1',
      senderId: 'u_a',
      text: DRAFT,
      sentAt: '2026-12-24T09:00:00Z',
      answeredBy: 'proxy',
    } as const;
    const owner = { id: 'u_a', name: '가온', tone: 1 as const };
    const { rerender } = render(
      <AiTextRow message={{ ...message, ownerConfirmed: true }} owner={owner} />,
    );
    expect(screen.getByText('가온이 확인하고 보냈어요')).toBeVisible();
    expect(screen.getByText('가온의 AI가 대신 전함')).toBeVisible();
    expect(screen.queryByText(/허용한 정보로|바로 답변/)).toBeNull();
    rerender(<AiTextRow message={message} owner={owner} />);
    expect(screen.queryByText(/확인하고 보냈어요/)).toBeNull();
  });

  it('US2.3 shows an edited sentence again and sends it only after another tap', async () => {
    const { server, sent } = room();
    renderLive(server, users.a, '/rooms/r_both');
    await card();
    fireEvent.click(button('고치기'));
    const field = screen.getByLabelText('보낼 문장');
    await waitFor(() => expect(field).toHaveFocus());
    expect(field).toHaveValue(DRAFT);
    expect(within(await card()).queryByRole('button', { name: /보내기/ })).toBeNull();
    fireEvent.change(field, { target: { value: ' 덜 매운 걸로 부탁해요 ' } });
    fireEvent.click(button('고친 내용 확인하기'));
    expect(await screen.findByText(/이대로 보낼지 확인해 주세요/)).toBeVisible();
    expect(screen.getByText('덜 매운 걸로 부탁해요')).toBeVisible();
    // The server no longer knows what my own words leave out.
    expect(screen.queryByText('전하지 않아요')).toBeNull();
    expect(sent).toEqual([['put', { text: '덜 매운 걸로 부탁해요' }]]);
    fireEvent.click(button('이번만 보내기'));
    await waitFor(() =>
      expect(sent.at(-1)).toEqual([
        'send',
        { text: '덜 매운 걸로 부탁해요', membership_version: 4 },
      ]),
    );
  });

  it('US2.3 cancels an edit without a request', async () => {
    const { server, sent } = room();
    renderLive(server, users.a, '/rooms/r_both');
    await card();
    fireEvent.click(button('고치기'));
    fireEvent.change(screen.getByLabelText('보낼 문장'), { target: { value: '다른 말' } });
    fireEvent.click(button('취소'));
    expect(screen.getByText(DRAFT)).toBeVisible();
    await waitFor(() => expect(button('고치기')).toHaveFocus());
    expect(sent).toEqual([]);
  });

  it('US2.8 keeps my words and explains why they cannot be sent', async () => {
    const { server, state } = room();
    Object.assign(state, { put: 409, reason: 'not_sendable' });
    renderLive(server, users.a, '/rooms/r_both');
    await card();
    fireEvent.click(button('고치기'));
    const field = screen.getByLabelText('보낼 문장');
    fireEvent.change(field, { target: { value: 'https://example.test' } });
    fireEvent.click(button('고친 내용 확인하기'));
    expect(await within(await card()).findByRole('alert')).toHaveTextContent(/링크, 연락처/);
    expect(field).toHaveValue('https://example.test');
  });

  it.each([
    ['US2.4', 'text_changed', { text: '다른 기기에서 고친 문장' }, /바뀐 문장을 다시 확인/],
    ['US2.6', 'members_changed', { audience: 3, membership_version: 5 }, /사람이 바뀌었어요/],
  ])('%s asks again after %s instead of sending', async (_id, reason, change, message) => {
    const { server, state, share, sent } = room();
    renderLive(server, users.a, '/rooms/r_both');
    await card();
    const next = { ...share, ...change };
    Object.assign(state, { send: 409, reason, shares: [next] });
    fireEvent.click(button('이번만 보내기'));
    expect(await within(await card()).findByRole('alert')).toHaveTextContent(message);
    expect(await screen.findByText(next.text)).toBeVisible();
    expect(await screen.findByText(new RegExp(`다른 ${next.audience}명`))).toBeVisible();
    state.send = 200;
    await waitFor(() => expect(button('이번만 보내기')).toBeEnabled());
    fireEvent.click(button('이번만 보내기'));
    await waitFor(() =>
      expect(sent.at(-1)).toEqual([
        'send',
        { text: next.text, membership_version: next.membership_version },
      ]),
    );
  });

  it('US3.1 declines without sending', async () => {
    const { server, sent } = room();
    renderLive(server, users.a, '/rooms/r_both');
    await card();
    fireEvent.click(button('안 보내기'));
    expect(await screen.findByText(/보내지 않았어요/)).toBeVisible();
    expect(sent).toEqual([['delete']]);
    expect(screen.queryByText(DRAFT)).toBeNull();
  });

  it('US3.2 removes an expired card and says nothing was sent', async () => {
    const { server, state } = room();
    renderLive(server, users.a, '/rooms/r_both');
    await card();
    Object.assign(state, { send: 404, shares: [] });
    fireEvent.click(button('이번만 보내기'));
    expect(await screen.findByText(/새로 보낸 것은 없어요/)).toBeVisible();
    expect(screen.queryByText(DRAFT)).toBeNull();
  });

  it('US3.4 only declines while my AI is disconnected, and says why', async () => {
    const { server, sent } = room({ connected: false });
    renderLive(server, users.a, '/rooms/r_both');
    const mine = within(await card());
    expect(await mine.findByText(/AI 연결이 끊겨 보내거나 고칠 수 없어요/)).toBeVisible();
    expect(button('이번만 보내기')).toBeDisabled();
    expect(button('고치기')).toBeDisabled();
    fireEvent.click(button('안 보내기'));
    await waitFor(() => expect(sent).toEqual([['delete']]));
  });
});
