import { fireEvent, render, screen, within } from '@testing-library/react';
import { Composer } from './Composer';

it('picks the first match on Enter while the list is open instead of sending a half name (N2)', () => {
  const send = vi.fn();
  render(
    <Composer
      members={[
        { id: 'p1', name: 'QA 다라', tone: 1 },
        { id: 'p2', name: 'QA 가나', tone: 1 },
      ]}
      onSend={send}
    />,
  );
  const box = screen.getByRole('textbox', { name: '메시지 입력' });
  fireEvent.change(box, { target: { value: '@QA 다' } });
  expect(within(screen.getByRole('navigation')).getAllByRole('button')).toHaveLength(1);
  fireEvent.keyDown(box, { key: 'Enter' });
  expect(send).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: /QA 다라 멘션 삭제/ })).toBeInTheDocument();
  fireEvent.change(box, { target: { value: '토요일 괜찮아?' } });
  fireEvent.keyDown(box, { key: 'Enter' });
  expect(send.mock.calls[0]?.[0]).toBe('@QA 다라 토요일 괜찮아?');
});

it('still sends on Enter when the open list has no match', () => {
  const send = vi.fn();
  render(<Composer members={[{ id: 'p1', name: 'QA 다라', tone: 1 }]} onSend={send} />);
  const box = screen.getByRole('textbox', { name: '메시지 입력' });
  fireEvent.change(box, { target: { value: '메일은 a@b' } });
  fireEvent.keyDown(box, { key: 'Enter' });
  expect(send).toHaveBeenCalledWith('메일은 a@b');
});
