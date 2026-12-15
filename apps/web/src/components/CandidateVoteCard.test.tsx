import { fireEvent, render, screen, within } from '@testing-library/react';
import type { CandidatesMessage, Member } from '../api';
import { CandidateVoteCard } from './CandidateVoteCard';

const members: Member[] = [
  { id: 'a', name: '가람', tone: 1, service: 'duet' },
  { id: 'b', name: '나래', tone: 2, service: 'dots' },
];

const message: CandidatesMessage = {
  kind: 'candidates',
  id: 'm1',
  title: '이번 주 점심 후보',
  caption: 'AI 2개가 확인',
  options: [
    { id: 'o1', label: '수 12/16 정오', availableMemberIds: ['a'] },
    {
      id: 'o2',
      label: '목 12/17 정오',
      availableMemberIds: ['a', 'b'],
      actionLabel: '목요일 정오로 정하기',
    },
  ],
  sentAt: '2026-12-15T10:00:00+09:00',
};

describe('CandidateVoteCard', () => {
  it('highlights the option most members can make and confirms it', () => {
    const onConfirm = vi.fn();
    render(<CandidateVoteCard message={message} members={members} onConfirm={onConfirm} />);
    const card = screen.getByRole('region', { name: '이번 주 점심 후보' });
    expect(card).toHaveTextContent('AI 2개가 확인');

    const [first, second] = within(card).getAllByRole('listitem');
    expect(first).not.toHaveAttribute('data-best');
    expect(second).toHaveAttribute('data-best', 'true');
    expect(second).toHaveTextContent('전원 가능');

    fireEvent.click(within(card).getByRole('button', { name: '목요일 정오로 정하기' }));
    expect(onConfirm).toHaveBeenCalledWith('o2');
  });

  it('says who can and cannot make each option', () => {
    render(<CandidateVoteCard message={message} members={members} />);
    expect(screen.getByRole('img', { name: '가능: 가람 / 어려움: 나래' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: '가능: 가람, 나래' })).toBeInTheDocument();
  });

  it('holds the unanimous label until membership is known', () => {
    render(<CandidateVoteCard message={message} members={[]} />);
    expect(screen.queryByText('전원 가능')).not.toBeInTheDocument();
  });

  it('falls back to a generic action label', () => {
    const plain = { ...message, options: [{ id: 'o1', label: 'x', availableMemberIds: ['a'] }] };
    render(<CandidateVoteCard message={plain} members={members} />);
    expect(screen.getByRole('button', { name: '이 시간으로 정하기' })).toBeInTheDocument();
    expect(screen.queryByText('전원 가능')).not.toBeInTheDocument();
  });
});
