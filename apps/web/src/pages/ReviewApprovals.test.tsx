import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderAt } from '../test/render';
import { approvalOf, ok, reviewServer } from '../test/review-server';

const PATH = '/settings/agents/review';
const conflict = { status: 409, body: { message: 'not_pending' } };
const press = (scope: HTMLElement, name: string) =>
  fireEvent.click(within(scope).getByRole('button', { name }));

describe('approvals (spec 052 US2)', () => {
  it('US2.1 lists only pending approvals that no plan card handles', async () => {
    reviewServer({
      approvals: [
        approvalOf(),
        approvalOf({ id: 'a2', kind: 'payment', summary: '간식비 결제' }),
        approvalOf({ id: 'a3', kind: 'calendar.add', summary: '민지 확인 필요: 소풍 확정할까?' }),
        approvalOf({
          id: 'a4',
          kind: 'calendar.add',
          request_id: 'q1',
          summary: '약속 카드가 처리',
        }),
        approvalOf({ id: 'a5', status: 'approved', summary: '이미 허용' }),
        approvalOf({ id: 'a6', status: 'expired', summary: '이미 만료' }),
        approvalOf({ id: 'a7', room_id: 'left', summary: '나간 방' }),
      ],
    });
    renderAt(PATH);
    const reservation = await screen.findByRole('article', { name: '예약 승인' });
    expect(within(reservation).getByText('한강 돗자리 대여 2개')).toBeVisible();
    expect(within(reservation).getByText('가족 모임')).toBeVisible();
    expect(within(reservation).getByText(/까지 확인할 수 있어요/)).toBeVisible();
    expect(screen.getByRole('article', { name: '결제 승인' })).toHaveTextContent('간식비 결제');
    expect(screen.getByRole('article', { name: '캘린더 추가 승인' })).toHaveTextContent(
      '소풍 확정할까?',
    );
    expect(screen.getAllByRole('article')).toHaveLength(3);
    for (const hidden of ['약속 카드가 처리', '이미 허용', '이미 만료', '나간 방'])
      expect(screen.queryByText(hidden)).toBeNull();
  });

  it.each([
    ['허용', 'approve', 'approved', '요청을 허용했어요.'],
    ['거절', 'reject', 'rejected', '요청을 거절했어요.'],
  ] as const)('US2.2 %s decides the approval on screen', async (button, action, status, done) => {
    const { writes } = reviewServer(
      { approvals: [approvalOf()] },
      { [`POST /approvals/a1/${action}`]: () => ok(approvalOf({ status })) },
    );
    renderAt(PATH);
    const card = await screen.findByRole('article', { name: '예약 승인' });
    expect(within(card).getByText('허용해도 다들이 대신 예약하지는 않아요.')).toBeVisible();
    press(card, button);
    press(card, button);
    expect(await screen.findByText(done)).toBeVisible();
    expect(screen.queryByRole('article')).toBeNull();
    expect(writes()).toEqual([`POST /approvals/a1/${action}`]);
  });

  it('US2.3 never carries a refused decision over to the changed summary', async () => {
    const { state, writes } = reviewServer(
      { approvals: [approvalOf()] },
      {
        'POST /approvals/a1/approve': () => {
          state.approvals = [
            approvalOf({ id: 'b1', summary: '한강 돗자리 대여 5개' }),
            approvalOf({ status: 'expired' }),
          ];
          return conflict;
        },
        'POST /approvals/b1/approve': () =>
          ok(approvalOf({ id: 'b1', summary: '한강 돗자리 대여 5개', status: 'approved' })),
      },
    );
    renderAt(PATH);
    press(await screen.findByRole('article', { name: '예약 승인' }), '허용');
    expect(
      await screen.findByText('요청 내용이 바뀌었어요. 새 내용을 다시 확인해 주세요.'),
    ).toBeVisible();
    expect(screen.queryByText('한강 돗자리 대여 2개')).toBeNull();
    const next = screen.getByRole('article', { name: '예약 승인' });
    expect(next).toHaveTextContent('한강 돗자리 대여 5개');
    expect(writes()).toEqual(['POST /approvals/a1/approve']);
    press(next, '허용');
    await screen.findByText('요청을 허용했어요.');
    expect(writes()).toEqual(['POST /approvals/a1/approve', 'POST /approvals/b1/approve']);
  });

  it('US2.3 says the content changed when a background read replaces it', async () => {
    const { state, writes } = reviewServer({ approvals: [approvalOf()] });
    renderAt(PATH);
    await screen.findByText('한강 돗자리 대여 2개');
    state.approvals = [
      approvalOf({ id: 'b1', summary: '한강 돗자리 대여 5개' }),
      approvalOf({ status: 'expired' }),
    ];
    window.dispatchEvent(new Event('visibilitychange'));
    expect(await screen.findByText('한강 돗자리 대여 5개')).toBeVisible();
    expect(screen.getByText(/요청 내용이 바뀌었어요/)).toBeVisible();
    expect(writes()).toEqual([]);
  });

  it.each([
    ['approved', '이미 허용한 요청이에요.'],
    ['rejected', '이미 거절한 요청이에요.'],
    ['expired', '기한이 지났거나 내용이 바뀌어 더 처리할 수 없는 요청이에요.'],
  ] as const)('US2.4 explains an approval that is already %s', async (status, text) => {
    const { state } = reviewServer(
      { approvals: [approvalOf()] },
      {
        'POST /approvals/a1/approve': () => {
          state.approvals = [approvalOf({ status })];
          return conflict;
        },
      },
    );
    renderAt(PATH);
    press(await screen.findByRole('article', { name: '예약 승인' }), '허용');
    expect(await screen.findByText(text)).toBeVisible();
    await waitFor(() => expect(screen.queryByRole('article')).toBeNull());
  });

  describe('request.create (spec 054 US6)', () => {
    const create = (over = {}) =>
      approvalOf({ kind: 'request.create', summary: '약속 투표 만들기: 송년회', ...over });
    const card = () => screen.findByRole('article', { name: '약속 투표 만들기' });

    it('US6.1 says before approving that it posts to the room at once', async () => {
      reviewServer({ approvals: [create()] });
      renderAt(PATH);
      const shown = await card();
      expect(shown).toHaveTextContent('송년회');
      expect(
        within(shown).getByText('허용하면 이 방에 약속 요청과 투표가 바로 올라가요.'),
      ).toBeVisible();
      expect(screen.queryByText(/바로 실행되지는 않아요/)).toBeNull();
    });

    it.each([
      ['허용', 'approve', 'consumed', '방에 약속 요청을 올렸어요.'],
      ['거절', 'reject', 'rejected', '거절했어요. 약속 요청을 만들지 않았어요.'],
    ] as const)('US6.2 %s says what happened in the room', async (button, action, status, done) => {
      reviewServer(
        { approvals: [create()] },
        { [`POST /approvals/a1/${action}`]: () => ok(create({ status })) },
      );
      renderAt(PATH);
      press(await card(), button);
      expect(await screen.findByText(done)).toBeVisible();
      expect(screen.queryByRole('article')).toBeNull();
    });

    it.each([
      ['consecutive_bot', /누군가 말한 뒤 다시 허용해 주세요/],
      ['rate_limit', /잠시 후 다시 허용해 주세요/],
      ['private_info', /제목을 바꿔 다시 시켜 주세요/],
      ['ai_access_off', /방 설정에서 켠 뒤 다시 허용해 주세요/],
      ['constructor', /처리하지 못했어요/],
    ])('US6.3 explains %s and keeps the approval waiting', async (reason, text) => {
      reviewServer(
        { approvals: [create()] },
        { 'POST /approvals/a1/approve': () => ({ status: 409, body: { reason } }) },
      );
      renderAt(PATH);
      press(await card(), '허용');
      expect(await screen.findByRole('alert')).toHaveTextContent(text);
      expect(within(await card()).getByRole('button', { name: '허용' })).toBeEnabled();
    });
  });
});
