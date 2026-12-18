import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { Member } from '../api';
import { Composer } from './Composer';
import { PendingReplies, type Waiting } from './PendingReplies';

const members: Member[] = ['다온', '윤서', '민재', '지우', '한결'].map((name, index) => ({
  name,
  id: String(index),
  tone: 1,
  ...(index ? { profile: { name: `보리${index}`, color: index, face: index } } : {}),
}));
it('places the mention trigger and 72px-min input inside one rounded field', () => {
  render(<Composer onAdd={vi.fn()} members={members} onSend={vi.fn()} />);
  const mention = screen.getByRole('button', { name: '멘션' });
  const input = screen.getByRole('textbox', { name: '메시지 입력' });
  expect(mention).toHaveClass('size-11');
  expect(mention.parentElement).toContainElement(input);
  expect(mention.parentElement).toHaveClass('rounded-[20px]');
  expect(input).toHaveClass('min-w-[72px]');
});
it('sorts connected owners, searches names and keeps chips at the cursor', () => {
  const send = vi.fn();
  render(<Composer members={members} onSend={send} />);
  const input = screen.getByRole('textbox', { name: '메시지 입력' });
  const type = (value: string) => fireEvent.change(input, { target: { value } });
  type('@');
  const nav = within(screen.getByRole('navigation'));
  expect(nav.getAllByRole('button')[1]).toHaveTextContent('윤서');
  type('@윤서의 AI');
  expect(nav.getByRole('button', { name: '윤서' })).toBeVisible();
  type('안녕 @보리1');
  fireEvent.keyDown(input, { key: 'ArrowDown' });
  expect(nav.getByRole('button', { name: '윤서' })).toHaveFocus();
  fireEvent.click(nav.getByRole('button', { name: /보리1/ }));
  type('내일 어때?');
  fireEvent.submit(input);
  expect(send.mock.calls[0]?.[0]).toBe('안녕 @보리1 내일 어때?');
  type('');
  fireEvent.keyDown(input, { key: 'Backspace' });
  expect(screen.queryByRole('button', { name: /멘션 삭제/ })).toBeNull();
  expect(input).toHaveValue('안녕 ');
});
it('limits individual AI chips to three but keeps people selectable', () => {
  render(<Composer members={members} onSend={vi.fn()} />);
  const input = screen.getByRole('textbox');
  for (const i of [1, 2, 3]) {
    fireEvent.change(input, { target: { value: '@' } });
    fireEvent.click(
      within(screen.getByRole('navigation')).getByRole('button', { name: new RegExp(`보리${i}`) }),
    );
  }
  fireEvent.change(input, { target: { value: '@' } });
  expect(screen.getByRole('button', { name: /보리4/ })).toBeDisabled();
  expect(screen.getByRole('button', { name: '@모두 · 이 방의 AI에게 묻기' })).toBeDisabled();
  expect(screen.getByRole('button', { name: '한결' })).toBeEnabled();
});
it('shows a slow hint only after 30 seconds and retries only the failed row', () => {
  vi.useFakeTimers();
  try {
    const retry = vi.fn();
    const row: Waiting = {
      since: Date.now(),
      requestId: 'r',
      roomId: 'a',
      ownerId: '1',
      stage: 'thinking',
    };
    const failed: Waiting = { ...row, ownerId: '2', stage: 'failed' };
    render(
      <PendingReplies
        rows={[row, failed]}
        member={(id) => members.find((m) => m.id === id) as Member}
        retry={retry}
        disabled={false}
      />,
    );
    act(() => vi.advanceTimersByTime(29999));
    expect(screen.queryByText('조금 걸려요')).toBeNull();
    act(() => vi.advanceTimersByTime(1));
    expect(screen.getByText('조금 걸려요')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: /다시 요청/ }));
    expect(retry).toHaveBeenCalledWith(failed);
  } finally {
    vi.useRealTimers();
  }
});
it('opens the modal over the composer, expands it and restores focus', async () => {
  const proto = HTMLDialogElement.prototype;
  const modal = proto.showModal,
    close = proto.close;
  proto.showModal = function () {
    this.open = true;
  };
  proto.close = function () {
    this.open = false;
  };
  try {
    render(<Composer members={members} onSend={vi.fn()} />);
    const trigger = screen.getByRole('button', { name: '멘션' });
    fireEvent.click(trigger);
    const dialog = screen.getByRole('dialog');
    const expand = within(dialog).getByRole('button', { name: '전체 보기' });
    expect(expand).toHaveFocus();
    fireEvent.click(expand);
    expect(dialog.style.height).toBe('95dvh');
    fireEvent.click(within(dialog).getByRole('button', { name: '닫기' }));
    await waitFor(() => expect(trigger).toHaveFocus());
  } finally {
    proto.showModal = modal;
    proto.close = close;
  }
});

it('keeps the half sheet on pointer cancellation and expands only past the drag threshold', () => {
  const proto = HTMLDialogElement.prototype;
  const modal = proto.showModal,
    close = proto.close;
  proto.showModal = function () {
    this.open = true;
  };
  proto.close = function () {
    this.open = false;
  };
  try {
    render(<Composer members={members} onSend={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: '멘션' }));
    const dialog = screen.getByRole('dialog');
    const expand = within(dialog).getByRole('button', { name: '전체 보기' });
    const handle = within(dialog).getByText('멘션');
    // jsdom does not register synthetic events as active pointers.
    Object.defineProperty(handle.parentElement, 'setPointerCapture', { value: vi.fn() });
    fireEvent.pointerDown(handle, { pointerId: 1, clientY: 410, button: 0 });
    fireEvent.pointerMove(handle, { pointerId: 1, clientY: 320 });
    fireEvent.pointerCancel(handle, { pointerId: 1 });
    expect(dialog.style.height).toBe('50dvh');
    fireEvent.pointerDown(handle, { pointerId: 2, clientY: 410, button: 0 });
    fireEvent.pointerUp(handle, { pointerId: 2, clientY: 360 });
    expect(dialog.style.height).toBe('95dvh');
    fireEvent.click(expand);
    expect(dialog.style.height).toBe('50dvh');

    fireEvent.click(within(dialog).getByRole('button', { name: '닫기' }));
  } finally {
    proto.showModal = modal;
    proto.close = close;
  }
});
