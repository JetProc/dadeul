import { act, fireEvent, waitFor, within } from '@testing-library/react';
import { FakeChatServer, users } from '../test/chat-socket';
import { renderLive } from '../test/render-live';

const send = (root: HTMLElement, text: string) => {
  const input = within(root).getByRole('textbox', { name: '메시지 입력' });
  fireEvent.change(input, { target: { value: text } });
  fireEvent.submit(input);
  return input;
};

describe('two people in the same room (US2.1)', () => {
  it('shows a sent message once on both screens; the draft clears only once stored', async () => {
    const server = FakeChatServer.withRooms();
    const a = renderLive(server, users.a, '/rooms/r_both');
    const b = renderLive(server, users.b, '/rooms/r_both');
    const rootA = a.container;
    const rootB = b.container;
    await within(rootA).findByText('아직 대화가 없어요');
    await within(rootB).findByText('아직 대화가 없어요');
    await waitFor(() =>
      expect(a.socket.joined.has('r_both') && b.socket.joined.has('r_both')).toBe(true),
    );

    a.socket.ackMode = 'hold';
    const input = send(rootA, '  토요일 어때  ');
    expect(input).toHaveValue('  토요일 어때  ');
    expect(a.socket.sends).toBe(1);
    // Stored and broadcast, but the sender has not had the ack yet: the draft stays.
    act(() => a.socket.held[0]?.());
    await within(rootB).findByText('토요일 어때');
    await waitFor(() => expect(input).toHaveValue(''));

    const id = server.messages.at(-1)?.id;
    for (const root of [rootA, rootB]) {
      expect(within(root).getAllByText('토요일 어때')).toHaveLength(1);
    }
    expect(within(rootA).getByText('토요일 어때').closest('article')).toHaveAccessibleName(
      '내 메시지',
    );
    expect(within(rootB).getByText('토요일 어때').closest('article')).toHaveAccessibleName(
      '가온의 메시지',
    );
    expect(server.messages.filter((m) => m.id === id)).toHaveLength(1);

    // Reply from b, then a opens the room again: still one of each.
    a.socket.ackMode = 'reply';
    send(rootB, '좋아');
    await within(rootA).findByText('좋아');
    await act(() => a.router.navigate('/'));
    await act(() => a.router.navigate('/rooms/r_both'));
    await within(rootA).findByText('좋아');
    expect(within(rootA).getAllByText('토요일 어때')).toHaveLength(1);
    expect(within(rootA).getAllByText('좋아')).toHaveLength(1);
  });
});
