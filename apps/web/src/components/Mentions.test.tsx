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
it('keeps the composer in a single field with unframed controls', () => {
  render(<Composer onAdd={vi.fn()} members={members} onSend={vi.fn()} />);
  const mention = screen.getByRole('button', { name: '멘션' });
  const input = screen.getByRole('textbox', { name: '메시지 입력' });
  expect(mention).toHaveClass('size-12');
  expect(mention.parentElement).toContainElement(input);
  expect(mention.parentElement).toHaveClass('room-message-field');
  expect(input.closest('.felt-card')).toBeNull();
  expect(mention.parentElement?.parentElement).toHaveClass('items-end');
  expect(screen.getByRole('button', { name: '보내기' })).toHaveClass('size-12');
  expect(input).toHaveClass('text-base');
  expect(input.tagName).toBe('TEXTAREA');
});
it('puts mention chips on a full-width row above the input with a 44px delete target', () => {
  render(<Composer members={members} onSend={vi.fn()} />);
  const input = screen.getByRole('textbox', { name: '메시지 입력' });
  expect(input).toHaveAttribute('placeholder', '메시지 입력');
  fireEvent.change(input, { target: { value: '@보리1' } });
  fireEvent.click(within(screen.getByRole('navigation')).getByRole('button', { name: '보리1' }));
  const remove = screen.getByRole('button', { name: 'AI 보리1 멘션 삭제' });
  expect(remove).toHaveClass('size-11');
  const chip = remove.closest('.felt-chip') as HTMLElement;
  expect(chip.closest('.felt-input')).toBeNull();
  expect(chip.parentElement).toHaveClass('flex', 'flex-wrap');
  expect(
    (chip.parentElement as HTMLElement).compareDocumentPosition(input) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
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
  expect(screen.getByRole('button', { name: '@모두 이 방의 AI에게 묻기' })).toBeDisabled();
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
it('opens the modal over the composer without extra chrome and restores keyboard focus on Escape', async () => {
  render(<Composer members={members} onSend={vi.fn()} />);
  const trigger = screen.getByRole('button', { name: '멘션' });
  fireEvent.click(trigger, { detail: 0 });
  const dialog = screen.getByRole('dialog');
  expect(within(dialog).queryByRole('button', { name: '전체 보기' })).not.toBeInTheDocument();
  expect(within(dialog).queryByRole('button', { name: '닫기' })).not.toBeInTheDocument();
  expect(
    within(dialog).queryByRole('textbox', { name: '멘션 메시지 입력' }),
  ).not.toBeInTheDocument();
  expect(dialog).toHaveFocus();
  fireEvent.keyDown(dialog, { key: 'Escape' });
  await waitFor(() => expect(trigger).toHaveFocus());
});

it('keeps the half sheet on pointer cancellation, expands upward and dismisses downward', () => {
  render(<Composer members={members} onSend={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: '멘션' }));
  const dialog = screen.getByRole('dialog');
  const handle = within(dialog).getByText('멘션');
  const dragRegion = dialog.querySelector('.touch-none') as HTMLElement;
  // jsdom does not register synthetic events as active pointers.
  Object.defineProperty(dragRegion, 'setPointerCapture', { value: vi.fn() });
  fireEvent.pointerDown(handle, { pointerId: 1, clientY: 410, button: 0 });
  fireEvent.pointerMove(handle, { pointerId: 1, clientY: 320 });
  fireEvent.pointerCancel(handle, { pointerId: 1 });
  expect(dialog.style.height).toBe('50dvh');
  fireEvent.pointerDown(handle, { pointerId: 2, clientY: 410, button: 0 });
  fireEvent.pointerUp(handle, { pointerId: 2, clientY: 360 });
  expect(dialog.style.height).toBe('95dvh');
  fireEvent.pointerDown(handle, { pointerId: 3, clientY: 120, button: 0 });
  fireEvent.pointerUp(handle, { pointerId: 3, clientY: 200 });
  expect(dialog.style.height).toBe('50dvh');
  fireEvent.pointerDown(handle, { pointerId: 4, clientY: 410, button: 0 });
  fireEvent.pointerUp(handle, { pointerId: 4, clientY: 480 });
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});

it('shows clean sheet header, pill search, consistent person column width and AI counter only after selection', () => {
  render(<Composer members={members} onSend={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: '멘션' }));
  const dialog = screen.getByRole('dialog');
  expect(within(dialog).getByRole('heading', { name: '멘션' })).toBeVisible();
  expect(within(dialog).queryByText(/AI \d\/3/)).not.toBeInTheDocument();
  expect(within(dialog).getByRole('searchbox', { name: '사람 또는 AI 이름 검색' })).toHaveClass(
    'text-base',
  );
  expect(within(dialog).getByRole('button', { name: '@모두 이 방의 AI에게 묻기' })).toBeVisible();
  // Person buttons keep a consistent 5-column width whether or not the member has a connected AI.
  expect(within(dialog).getByRole('button', { name: '다온' })).toHaveClass('col-span-5');
  expect(within(dialog).getByRole('button', { name: '윤서' })).toHaveClass('col-span-5');
  const aiOption = within(dialog).getByRole('button', { name: '보리1' });
  expect(aiOption).toHaveClass('felt-card');
  expect(aiOption).not.toHaveClass('felt-surface');
  fireEvent.click(aiOption);
  expect(screen.getByText('@보리1')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: '멘션' }));
  const again = screen.getByRole('dialog');
  expect(within(again).getByText('AI 1/3')).toBeVisible();
  fireEvent.keyDown(again, { key: 'Escape' });
});

it('tracks the finger with transform and settles in 190ms, skipping motion when reduced', () => {
  const restoreMatchMedia = window.matchMedia;
  const restoreAnimate = Element.prototype.animate;
  try {
    const animate = vi.fn();
    Element.prototype.animate = animate;
    window.matchMedia = vi.fn().mockReturnValue({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }) as unknown as typeof window.matchMedia;
    render(<Composer members={members} onSend={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: '멘션' }));
    const dialog = screen.getByRole('dialog');
    Object.defineProperty(dialog, 'getBoundingClientRect', {
      value: () => ({
        top: dialog.style.height === '95dvh' ? 100 : 0,
        left: 0,
        right: 390,
        bottom: dialog.style.height === '95dvh' ? 900 : 500,
        width: 390,
        height: dialog.style.height === '95dvh' ? 800 : 500,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      }),
    });
    const dragRegion = dialog.querySelector('.touch-none') as HTMLElement;
    Object.defineProperty(dragRegion, 'setPointerCapture', { value: vi.fn() });
    fireEvent.pointerDown(dragRegion, { pointerId: 1, clientY: 300, button: 0 });
    fireEvent.pointerMove(dragRegion, { pointerId: 1, clientY: 340 });
    expect(dialog.style.transform).toBe('translateY(40px)');
    fireEvent.pointerUp(dragRegion, { pointerId: 1, clientY: 340 });
    expect(dialog.style.height).toBe('50dvh');
    expect(dialog.style.transform).toBe('');
    expect(animate).toHaveBeenCalledWith(
      expect.any(Array),
      expect.objectContaining({ duration: 190, easing: 'cubic-bezier(0.22,1,0.36,1)' }),
    );
    animate.mockClear();
    window.matchMedia = vi.fn().mockReturnValue({
      matches: true,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }) as unknown as typeof window.matchMedia;
    fireEvent.pointerDown(dragRegion, { pointerId: 2, clientY: 300, button: 0 });
    fireEvent.pointerUp(dragRegion, { pointerId: 2, clientY: 220 });
    expect(dialog.style.height).toBe('95dvh');
    expect(animate).not.toHaveBeenCalled();
    fireEvent.keyDown(dialog, { key: 'Escape' });
  } finally {
    window.matchMedia = restoreMatchMedia;
    Element.prototype.animate = restoreAnimate;
  }
});

it('starts dragging from the visible drag handle itself', () => {
  const restoreAnimate = Element.prototype.animate;
  try {
    Element.prototype.animate = vi.fn();
    render(<Composer members={members} onSend={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: '멘션' }));
    const dialog = screen.getByRole('dialog');
    Object.defineProperty(dialog, 'getBoundingClientRect', {
      value: () => ({
        top: dialog.style.height === '95dvh' ? 100 : 0,
        left: 0,
        right: 320,
        bottom: dialog.style.height === '95dvh' ? 900 : 500,
        width: 320,
        height: dialog.style.height === '95dvh' ? 800 : 500,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      }),
    });
    const handle = dialog.querySelector('.bg-line');
    expect(handle).not.toBeNull();
    const dragRegion = dialog.querySelector('.touch-none');
    expect(dragRegion).not.toBeNull();
    Object.defineProperty(dragRegion, 'setPointerCapture', { value: vi.fn() });
    fireEvent.pointerDown(handle as HTMLElement, { pointerId: 7, clientY: 300, button: 0 });
    fireEvent.pointerMove(handle as HTMLElement, { pointerId: 7, clientY: 340 });
    expect(dialog.style.transform).toBe('translateY(40px)');
    fireEvent.pointerUp(handle as HTMLElement, { pointerId: 7, clientY: 340 });
    expect(dialog.style.height).toBe('50dvh');
    fireEvent.keyDown(dialog, { key: 'Escape' });
  } finally {
    Element.prototype.animate = restoreAnimate;
  }
});

it('styles pending replies as an AI sketch bubble with Moin avatar and progress labels', () => {
  const row: Waiting = {
    since: Date.now(),
    requestId: 'r',
    roomId: 'a',
    ownerId: '1',
    stage: 'calendar',
  };
  const { container } = render(
    <PendingReplies
      rows={[row]}
      member={(id) => members.find((m) => m.id === id) as Member}
      retry={vi.fn()}
      disabled={false}
    />,
  );
  const status = screen.getByRole('status');
  expect(status).toHaveClass(
    'bg-ai-surface',
    'border-ai-line',
    'border-l-ai-accent',
    'rounded-bubble',
  );
  expect(within(status).getByText('보리1')).toBeVisible();
  expect(within(status).getByText('일정 확인 중')).toBeVisible();
  expect(status.querySelector('.bg-ai-surface')).toBeNull();
  expect(container.querySelector('button[aria-label="모인 톡 건드리기"]')).toBeInTheDocument();
});

it('sends with Enter but preserves Shift+Enter and Korean composition', () => {
  const send = vi.fn();
  render(<Composer members={members} onSend={send} />);
  const box = screen.getByRole('textbox', { name: '메시지 입력' });
  fireEvent.change(box, { target: { value: '토요일에\n만나요' } });
  fireEvent.keyDown(box, { key: 'Enter', isComposing: true });
  fireEvent.keyDown(box, { key: 'Enter', shiftKey: true });
  expect(send).not.toHaveBeenCalled();
  fireEvent.keyDown(box, { key: 'Enter' });
  expect(send).toHaveBeenCalledWith('토요일에\n만나요');
});

it('keeps letters typed right after picking a mention in order (P2)', () => {
  const frames: FrameRequestCallback[] = [];
  const raf = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => frames.push(cb));
  const send = vi.fn();
  render(<Composer members={members} onSend={send} />);
  const box = screen.getByRole('textbox', { name: '메시지 입력' }) as HTMLTextAreaElement;
  fireEvent.change(box, { target: { value: '@윤' } });
  fireEvent.click(within(screen.getByRole('navigation')).getByRole('button', { name: '윤서' }));
  // The person types before the next frame: the draft is "(괄" with the caret after it.
  fireEvent.change(box, { target: { value: '(괄' } });
  box.setSelectionRange(2, 2);
  act(() => {
    for (const frame of frames.splice(0)) frame(0);
  });
  expect(box.selectionStart).toBe(2);
  const at = box.selectionStart ?? 0;
  fireEvent.change(box, {
    target: { value: `${box.value.slice(0, at)}호) 보냄${box.value.slice(at)}` },
  });
  fireEvent.submit(box);
  expect(send.mock.calls[0]?.[0]).toBe('@윤서 (괄호) 보냄');
  raf.mockRestore();
});

it('puts the caret before the rest of the text as soon as a mid-sentence mention is picked (P2)', () => {
  const raf = vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(1);
  render(<Composer members={members} onSend={vi.fn()} />);
  const box = screen.getByRole('textbox', { name: '메시지 입력' }) as HTMLTextAreaElement;
  fireEvent.change(box, { target: { value: '@윤 내일 봐' } });
  box.setSelectionRange(2, 2);
  fireEvent.select(box);
  fireEvent.click(within(screen.getByRole('navigation')).getByRole('button', { name: '윤서' }));
  // No frame has run yet, so the next letter must already go in front of " 내일 봐".
  expect(box).toHaveValue(' 내일 봐');
  expect(box.selectionStart).toBe(0);
  raf.mockRestore();
});
