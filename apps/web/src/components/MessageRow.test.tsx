import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { AgentMessage, Member, TextMessage } from '../api';
import { AgentMessageRow, MyMessageRow, PersonMessageRow, SystemLine } from './MessageRow';
import { DayDivider } from './MessageTime';

const sender: Member = { id: 'u_mom', name: '엄마', tone: 1 };

it('marks the day divider time with tabular-nums', () => {
  const { container } = render(<DayDivider sentAt="2026-12-18T14:10:00+09:00" />);
  expect(container.querySelector('time')).toHaveClass('tabular-nums');
});

describe('speech bubbles (spec 034 US3.2–US3.4, US1.6)', () => {
  it('draws a person bubble on paper surface with only the top-left corner tucked', () => {
    const message: TextMessage = {
      kind: 'text',
      id: 'm1',
      senderId: 'u_mom',
      text: '오늘 저녁에 다 같이 먹게 우유랑 두부 좀 사다 줄 사람?',
      sentAt: '2026-12-17T14:10:00+09:00',
    };
    render(<PersonMessageRow message={message} sender={sender} />);
    const row = screen.getByRole('article', { name: '엄마의 메시지' });
    const bubble = within(row)
      .getByText(/우유랑 두부/)
      .closest('p');
    expect(bubble).toHaveClass(
      'rounded-bubble',
      'rounded-tl-[4px]',
      'border',
      'border-line',
      'bg-surface',
      'text-base',
    );
    expect(within(row).getByText('엄마')).toHaveClass('text-sub-chip');
    expect(within(row).getByText('엄마').parentElement).toHaveClass('text-footnote');
    expect(row.querySelector('.rounded-md')).not.toBeNull();
    expect(within(row).queryByText('AI')).toBeNull();
  });

  it('draws my bubble on raspberry with only the top-right corner tucked', () => {
    render(
      <MyMessageRow
        message={{
          kind: 'text',
          id: 'm2',
          senderId: 'u_me',
          text: '@모아 연말 식사 날짜도 같이 봐 줘',
          sentAt: '2026-12-17T14:12:00+09:00',
        }}
      />,
    );
    const row = screen.getByRole('article', { name: '내 메시지' });
    expect(row).toHaveClass('justify-end');
    const bubble = within(row)
      .getByText(/연말 식사/)
      .closest('p');
    expect(bubble).toHaveClass('rounded-bubble', 'rounded-tr-[4px]', 'bg-brand', 'text-on-brand');
    expect(within(row).getByText('@모아').tagName).toBe('STRONG');
  });

  it('draws an AI bubble on neutral grey with sketch border, AI badge and evidence line', () => {
    const message: AgentMessage = {
      kind: 'agent',
      id: 'm3',
      senderId: 'u_jisu',
      service: 'dots',
      answeredBy: 'proxy',
      text: '우유·두부 장보기 목록에 적어 뒀어요.',
      chips: [
        { variant: 'fact', label: '지수 캘린더 기준' },
        { variant: 'guard', label: '일정 이름 비공개' },
      ],
      sentAt: '2026-12-17T14:14:00+09:00',
    };
    render(<AgentMessageRow message={message} owner={{ id: 'u_jisu', name: '지수', tone: 2 }} />);
    const row = screen.getByRole('article', { name: '지수의 AI의 메시지' });
    expect(row.querySelector('.bg-ai-surface')).not.toBeNull();
    expect(row.querySelector('.rounded-bubble')).toHaveClass(
      'border-ai-line',
      'bg-ai-surface',
      'rounded-tl-[4px]',
    );
    const badge = within(row).getByText('AI');
    expect(badge).toHaveClass('rounded-chip', 'border-ai-line', 'text-meta');
    expect(within(row).getByText(/허용한 정보로 답했어요/)).toBeVisible();
    expect(within(row).getByText('지수 캘린더 기준')).toBeVisible();
    expect(within(row).getByText('일정 이름 비공개')).toBeVisible();
    expect(row.querySelector('svg.rounded-full')).not.toBeNull();
    expect(row.textContent).not.toMatch(/[\u{1F300}-\u{1FAFF}]/u);
  });
});

it('opens only conversation links in isolated tabs without sending a referrer (059)', () => {
  const url = 'https://example.com/qa';
  const message: TextMessage = {
    kind: 'text',
    id: 'm',
    text: url,
    senderId: sender.id,
    sentAt: '2026-12-17T14:10:00+09:00',
  };
  render(
    <>
      <PersonMessageRow message={message} sender={sender} />
      <MyMessageRow message={message} />
      <SystemLine text={url} />
    </>,
  );
  const links = screen.getAllByRole('link', { name: url });
  expect(links).toHaveLength(2);
  for (const link of links) {
    expect(link).toHaveAttribute('href', url);
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(link).toHaveAttribute('referrerpolicy', 'no-referrer');
    expect(link).toHaveClass('underline');
  }
});
