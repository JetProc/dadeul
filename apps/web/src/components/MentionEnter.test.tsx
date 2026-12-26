import { fireEvent, render, screen, within } from '@testing-library/react';
import type { Member } from '../api';
import { Composer } from './Composer';

const minji: Member = { id: 'p1', name: '민지', tone: 1 };
const minjisu: Member = { id: 'p2', name: '민지수', tone: 1, profile: null };
const junho: Member = {
  id: 'p3',
  name: '준호',
  tone: 1,
  profile: { name: '보리', face: 1, color: 3 },
};

function typeAndEnter(members: Member[], value: string, init: object = {}) {
  const send = vi.fn();
  render(<Composer members={members} onSend={send} />);
  const box = screen.getByRole('textbox', { name: '메시지 입력' });
  fireEvent.change(box, { target: { value } });
  fireEvent.keyDown(box, { key: 'Enter', ...init });
  const chips = screen
    .queryAllByRole('button', { name: /멘션 삭제$/ })
    .map((b) => b.getAttribute('aria-label'));
  return { send, box, chips };
}

it('picks the only match on Enter while the list is open instead of sending a half name (N2)', () => {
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

it.each(['@이', '@방', '@에게', '@두'])('does not select everyone for %s', (value) => {
  const { send, chips } = typeAndEnter([minji], value);
  expect(chips).toEqual([]);
  expect(send).toHaveBeenCalledWith(value);
});

it('still sends on Enter when the open list has no match', () => {
  const send = vi.fn();
  render(<Composer members={[{ id: 'p1', name: 'QA 다라', tone: 1 }]} onSend={send} />);
  const box = screen.getByRole('textbox', { name: '메시지 입력' });
  fireEvent.change(box, { target: { value: '메일은 a@b' } });
  fireEvent.keyDown(box, { key: 'Enter' });
  expect(send).toHaveBeenCalledWith('메일은 a@b');
});

it.each([
  ['@민지', '사람 민지 멘션 삭제'],
  ['@민지수', '사람 민지수 멘션 삭제'],
  ['@민지수의 AI', 'AI 민지수의 AI 멘션 삭제'],
  ['@보리', 'AI 보리 멘션 삭제'],
  ['@준호의 AI', 'AI 보리 멘션 삭제'],
  ['@보', 'AI 보리 멘션 삭제'],
  ['@모', 'AI 모두 멘션 삭제'],
  ['@모두', 'AI 모두 멘션 삭제'],
])('Enter on %s picks exactly that target (N2)', (typed, chip) => {
  const { send, chips } = typeAndEnter([minji, minjisu, junho], typed);
  expect(chips).toEqual([chip]);
  expect(send).not.toHaveBeenCalled();
});

it.each([
  ['a partial name that fits several', [minji, minjisu, junho], '@민'],
  ['two people with the same name', [minji, { ...minji, id: 'p4' }], '@민지'],
  ['a person and an AI with the same name', [junho, { ...minji, name: '보리' }], '@보리'],
  ['only the @ sign', [minji], '@'],
])('Enter neither picks nor sends for %s, and asks to choose (N2)', (_case, members, typed) => {
  const { send, box, chips } = typeAndEnter(members, typed);
  expect(chips).toEqual([]);
  expect(send).not.toHaveBeenCalled();
  expect(box).toHaveValue(typed);
  expect(screen.getByRole('status')).toHaveTextContent('목록에서 부를 대상을 골라 주세요.');
  fireEvent.change(box, { target: { value: `${typed}x` } });
  expect(screen.queryByText('목록에서 부를 대상을 골라 주세요.')).not.toBeInTheDocument();
});

it('Enter does not fall through to a longer name when the exact one is already picked (N2)', () => {
  const { send, box } = typeAndEnter([minji, minjisu], '@민지');
  fireEvent.change(box, { target: { value: '@민지' } });
  fireEvent.keyDown(box, { key: 'Enter' });
  expect(screen.getAllByRole('button', { name: /멘션 삭제$/ })).toHaveLength(1);
  expect(send).not.toHaveBeenCalled();
});

it.each([
  ['composing Hangul', { isComposing: true }],
  ['composing Hangul (keyCode 229)', { keyCode: 229 }],
  ['holding the key down', { repeat: true }],
])('Enter neither picks nor sends while %s (N2)', (_case, init) => {
  const { send, chips } = typeAndEnter([minji], '@민지', init);
  expect(chips).toEqual([]);
  expect(send).not.toHaveBeenCalled();
});

it('the mention sheet search follows the same Enter rule (N2)', () => {
  render(<Composer members={[minji, minjisu, junho]} onSend={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: '멘션' }));
  const search = screen.getByRole('searchbox', { name: '사람 또는 AI 이름 검색' });
  fireEvent.change(search, { target: { value: '민' } });
  fireEvent.keyDown(search, { key: 'Enter' });
  expect(screen.getByText('목록에서 부를 대상을 골라 주세요.')).toBeInTheDocument();
  fireEvent.change(search, { target: { value: '민지' } });
  fireEvent.keyDown(search, { key: 'Enter', isComposing: true });
  expect(screen.queryByRole('button', { name: /멘션 삭제$/ })).not.toBeInTheDocument();
  fireEvent.keyDown(search, { key: 'Enter' });
  expect(screen.getByRole('button', { name: '사람 민지 멘션 삭제' })).toBeInTheDocument();
});
