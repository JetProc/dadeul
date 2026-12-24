import { fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderAt } from '../test/render';
import { approvalOf, auditOf, heldOf, ok, reviewServer } from '../test/review-server';

const PATH = '/settings/agents/review';

describe('review screen states (spec 052 US4.1, US5)', () => {
  it('US5.1 says both parts are empty and keeps three tabs with 내 AI selected', async () => {
    reviewServer();
    renderAt(PATH);
    expect(await screen.findByText('지금 확인할 것이 없어요.')).toBeVisible();
    expect(await screen.findByText('이 방에 남은 기록이 없어요.')).toBeVisible();
    const tabs = within(screen.getByRole('navigation', { name: '주 메뉴' })).getAllByRole('link');
    expect(tabs).toHaveLength(3);
    expect(tabs[1]).toHaveAttribute('aria-current', 'page');
    expect(document.body.textContent).not.toMatch(/대리인|·|\p{Extended_Pictographic}/u);
  });

  it('US5.1 never calls a failed read empty', async () => {
    let fail = true;
    reviewServer({}, { 'GET /rooms': () => (fail ? { status: 500 } : ok([])) });
    renderAt(PATH);
    expect(await screen.findByText('확인할 것을 불러오지 못했어요')).toBeVisible();
    expect(screen.queryByText('지금 확인할 것이 없어요.')).toBeNull();
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: '다시 시도' }));
    expect(await screen.findByText('지금 확인할 것이 없어요.')).toBeVisible();
    expect(await screen.findByText('AI 연결에 남은 기록이 없어요.')).toBeVisible();
  });

  it('US5.1 reports failed approvals and records separately', async () => {
    reviewServer(
      { held: { r1: [heldOf()] } },
      {
        'GET /approvals': () => ({ status: 500 }),
        'GET /audit/rooms/r1/entries': () => ({ status: 500 }),
      },
    );
    renderAt(PATH);
    expect(await screen.findByText('승인 요청을 불러오지 못했어요.')).toBeVisible();
    expect(await screen.findByText('기록을 불러오지 못했어요')).toBeVisible();
    expect(screen.getByText('돗자리는 내가 챙길게요')).toBeVisible();
  });

  it('US5.2 blocks approving but not rejecting or deleting while disconnected', async () => {
    const { writes } = reviewServer(
      {
        connected: false,
        held: { r1: [heldOf()] },
        approvals: [approvalOf()],
        audit: { r1: [auditOf()] },
      },
      { 'POST /approvals/a1/reject': () => ok(approvalOf({ status: 'rejected' })) },
    );
    renderAt(PATH);
    const held = await screen.findByRole('article', { name: '보류된 메시지' });
    const approval = await screen.findByRole('article', { name: '예약 승인' });
    expect(screen.getByRole('link', { name: '다시 연결하기' })).toBeVisible();
    expect(within(held).getByRole('button', { name: '승인' })).toBeDisabled();
    expect(within(held).getByRole('button', { name: '수정' })).toBeDisabled();
    expect(within(held).getByRole('button', { name: '거절' })).toBeEnabled();
    expect(within(approval).getByRole('button', { name: '허용' })).toBeDisabled();
    expect(await screen.findByRole('button', { name: '지우기' })).toBeEnabled();
    fireEvent.click(within(approval).getByRole('button', { name: '거절' }));
    expect(await screen.findByText('요청을 거절했어요.')).toBeVisible();
    expect(writes()).toEqual(['POST /approvals/a1/reject']);
  });

  it('US5.2 explains a decision refused because the connection just ended', async () => {
    reviewServer(
      { held: { r1: [heldOf()] } },
      {
        'POST /rooms/r1/held/h1/approve': () => ({
          status: 403,
          body: { error: 'ai_connection_required' },
        }),
      },
    );
    renderAt(PATH);
    const card = await screen.findByRole('article', { name: '보류된 메시지' });
    fireEvent.click(within(card).getByRole('button', { name: '승인' }));
    expect(await within(card).findByRole('alert')).toHaveTextContent('AI 연결이 끊겨');
    expect(within(card).getByText('돗자리는 내가 챙길게요')).toBeVisible();
  });

  it('US4.1 opens from the 내 AI home with the number of waiting items', async () => {
    reviewServer(
      { held: { r1: [heldOf()] }, approvals: [approvalOf()] },
      {
        'GET /memory': () =>
          ok({
            assistant: null,
            connect_action: { label: '비서 연결하기', href: '/settings/agents/connect' },
            pending_count: 0,
            categories: [],
            empty_collapsed_label: '더 알려 줄래요?',
          }),
      },
    );
    const router = renderAt('/settings/agents');
    fireEvent.click(await screen.findByRole('link', { name: '확인을 기다리는 것 2개' }));
    expect(await screen.findByRole('heading', { name: '확인할 것과 지난 기록' })).toBeVisible();
    expect(router.state.location.pathname).toBe(PATH);
  });
});
