import { act, fireEvent, screen, within } from '@testing-library/react';
import { renderAt } from '../test/render-chat';

const room = '/rooms/r_classmates';

describe('ChatRoomPage', () => {
  it('shows the room title, status and the AIs watching the room', async () => {
    renderAt(room);
    expect(await screen.findByRole('heading', { name: '대학 동기' })).toBeInTheDocument();
    expect(screen.getByText('약속 잡기 진행 중')).toBeInTheDocument();
    const watch = screen.getByRole('region', { name: '이 방을 보는 AI' });
    expect(within(watch).getAllByRole('img')).toHaveLength(4);
    expect(within(watch).getByRole('img', { name: '준호의 AI (Dots)' })).toBeInTheDocument();
    expect(within(watch).getByRole('link', { name: '보호 규칙' })).toHaveAttribute(
      'href',
      expect.stringContaining('packages/privacy-guard'),
    );
    expect(screen.getByRole('link', { name: '채팅 목록으로' })).toHaveAttribute('href', '/');
  });

  it('renders people, my own messages and AI messages differently', async () => {
    renderAt(room);
    const person = await screen.findByRole('article', { name: '준호의 메시지' });
    expect(person).toHaveTextContent('연말에 한 번 보자');

    const mine = screen.getByRole('article', { name: '내 메시지' });
    expect(mine).toHaveClass('justify-end');
    expect(within(mine).getByText('@다들').tagName).toBe('STRONG');

    const agent = screen.getByRole('article', { name: '준호의 AI(Dots)의 메시지' });
    expect(agent).toHaveTextContent('준호의 AIDots');
    const chips = within(agent).getByRole('group', { name: '근거와 보호' });
    expect(within(chips).getByText('준호 캘린더 기준')).toHaveClass('text-fact');
    expect(within(chips).getByText('일정 이름 비공개')).toHaveClass('text-guard');
    expect(agent.querySelector('[data-service="dots"]')).not.toBeNull();

    const proxy = screen.getByRole('article', { name: '하은의 AI(Duet)의 메시지' });
    expect(proxy).toHaveAttribute('data-answered-by', 'proxy');
    expect(within(proxy).getByText('즉시 응답')).toHaveClass('text-sub');
    expect(proxy).toHaveTextContent('회사 일정은 Duet이 다음 확인 때 다시 볼게요');
  });

  it('shows the candidate vote card with the best option first', async () => {
    renderAt(room);
    const card = await screen.findByRole('region', { name: '다음 주 저녁 후보' });
    expect(within(card).getByText('전원 가능')).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: '토요일 오후 6시로 정하기' })).toBeVisible();
  });

  it('sends a message and shows it as mine', async () => {
    renderAt(room);
    const input = await screen.findByRole('textbox', { name: '메시지 입력' });
    fireEvent.change(input, { target: { value: '  좋아  ' } });
    fireEvent.submit(input);
    const sent = await screen.findByText('좋아');
    expect(sent.closest('article')).toHaveAccessibleName('내 메시지');
    expect(input).toHaveValue('');
  });

  it('does not send blank messages', async () => {
    const { api } = renderAt(room);
    const spy = vi.spyOn(api, 'sendMessage');
    const input = await screen.findByRole('textbox', { name: '메시지 입력' });
    fireEvent.change(input, { target: { value: '   ' } });
    fireEvent.submit(input);
    expect(spy).not.toHaveBeenCalled();
  });

  it('starts with @다들 from the suggestion bar, or dismisses it', async () => {
    renderAt(room);
    const bar = await screen.findByRole('complementary', { name: '제안' });
    expect(bar).toHaveTextContent('약속 잡기를 시작할까요?');
    fireEvent.click(within(bar).getByRole('button', { name: '시작' }));
    expect(screen.getByRole('textbox', { name: '메시지 입력' })).toHaveValue('@다들 ');
    expect(screen.queryByRole('complementary', { name: '제안' })).not.toBeInTheDocument();
  });

  it('closes the suggestion bar', async () => {
    renderAt(room);
    const bar = await screen.findByRole('complementary', { name: '제안' });
    fireEvent.click(within(bar).getByRole('button', { name: '닫기' }));
    expect(screen.queryByRole('complementary', { name: '제안' })).not.toBeInTheDocument();
  });

  it('shows messages that arrive from others in real time', async () => {
    const { api } = renderAt(room);
    await screen.findByRole('article', { name: '준호의 메시지' });
    act(() => {
      api.deliver('r_classmates', {
        kind: 'text',
        id: 'live_1',
        senderId: 'u_seoyeon',
        text: '나도 토요일 좋아',
        sentAt: '2026-12-15T19:10:00+09:00',
      });
    });
    const live = await screen.findByText('나도 토요일 좋아');
    expect(live.closest('article')).toHaveAccessibleName('서연의 메시지');
  });

  it('shows the confirmation card in a confirmed room', async () => {
    renderAt('/rooms/r_club');
    const card = await screen.findByRole('region', { name: '약속이 확정됐어요' });
    expect(card).toHaveTextContent('12월 20일 (일) 오전 9시');
    expect(within(card).getByText('3/3')).toBeInTheDocument();
    expect(screen.getByText('약속 확정됨')).toBeInTheDocument();
  });

  it('says so when the room does not exist', async () => {
    renderAt('/rooms/nope');
    expect(await screen.findByText('채팅방을 찾을 수 없어요')).toBeInTheDocument();
  });
});
