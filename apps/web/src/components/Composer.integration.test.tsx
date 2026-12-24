import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { FakeChatServer, users } from '../test/chat-socket';
import { renderLive } from '../test/render-live';

async function openRoom() {
  const server = FakeChatServer.withRooms();
  const live = renderLive(server, users.a, '/rooms/r_both');
  await screen.findByText('아직 대화가 없어요');
  await waitFor(() => expect(live.socket.joined.has('r_both')).toBe(true));
  const input = screen.getByRole('textbox', { name: '메시지 입력' });
  const type = (value: string) => fireEvent.change(input, { target: { value } });
  const submit = () => fireEvent.submit(input);
  return { server, ...live, input, type, submit };
}

describe('Composer with the room server (US2.4)', () => {
  it('does not send blank text or more than 2,000 characters; sends exactly 2,000', async () => {
    const { socket, input, type, submit } = await openRoom();
    type('   ');
    submit();
    type(`${'가'.repeat(2001)}`);
    submit();
    expect(socket.sends).toBe(0);
    expect(screen.getByRole('alert')).toHaveTextContent('2,000자까지 보낼 수 있어요');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    type(`  ${'가'.repeat(2000)}  `);
    submit();
    await waitFor(() => expect(input).toHaveValue(''));
    expect(socket.sends).toBe(1);
  });

  it('sends once however often it is submitted while sending', async () => {
    const { socket, input, type, submit } = await openRoom();
    socket.ackMode = 'hold';
    type('한 번만');
    submit();
    submit();
    submit();
    expect(socket.sends).toBe(1);
    expect(input).toHaveAttribute('readonly');
    act(() => socket.held[0]?.());
    await waitFor(() => expect(input).toHaveValue(''));
    expect(screen.getAllByText('한 번만')).toHaveLength(1);
  });

  it.each([
    ['invalid_input', '보낼 수 없는 내용이에요'],
    ['internal', '보내지 못했어요'],
  ])('keeps the draft on %s and does not resend', async (code, notice) => {
    const { socket, input, type, submit } = await openRoom();
    const original = socket.timeout.bind(socket);
    socket.timeout = (ms: number) => ({
      emitWithAck: async (event: string, payload: { room_id: string; text: string }) => {
        await original(ms)
          .emitWithAck(event, { ...payload, room_id: 'r_none' })
          .catch(() => undefined);
        return { ok: false, error: { code, message: 'x' } } as never;
      },
    });
    type('초안');
    submit();
    expect(await screen.findByText(new RegExp(notice))).toBeInTheDocument();
    expect(input).toHaveValue('초안');
    await new Promise((r) => setTimeout(r, 20));
    expect(socket.sends).toBe(1);
  });

  it('on a 10 second timeout keeps the draft, says the result is unknown and rereads history', async () => {
    const { server, socket, input, type, submit } = await openRoom();
    socket.ackMode = 'timeout';
    const reads = server.calls.filter((c) => c.op === 'listMessages').length;
    type('결과 모름');
    submit();
    expect(await screen.findByText(/전송 결과를 확인하지 못했어요/)).toBeInTheDocument();
    expect(input).toHaveValue('결과 모름');
    await waitFor(() =>
      expect(server.calls.filter((c) => c.op === 'listMessages').length).toBeGreaterThan(reads),
    );
    await new Promise((r) => setTimeout(r, 20));
    expect(socket.sends).toBe(1);
  });

  it('blocks sending while disconnected and keeps the draft', async () => {
    const { socket, input, type, submit } = await openRoom();
    act(() => socket.drop());
    expect(screen.getByText(/연결이 끊겼어요/)).toBeInTheDocument();
    // Korean words stay whole when the notice wraps on a narrow screen.
    expect(screen.getByText(/연결이 끊겼어요/)).toHaveClass('break-keep');
    type('오프라인 초안');
    submit();
    expect(socket.sends).toBe(0);
    expect(input).toHaveValue('오프라인 초안');
  });
});
