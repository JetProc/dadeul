import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderAt } from '../test/render';
import { heldOf, ok, reviewServer } from '../test/review-server';

const PATH = '/settings/agents/review';
const conflict = (reason: string) => () => ({ status: 409, body: { reason } });
const heldCard = () => screen.findByRole('article', { name: '보류된 메시지' });
const press = (scope: HTMLElement, name: string) =>
  fireEvent.click(within(scope).getByRole('button', { name }));

afterEach(() => vi.useRealTimers());

describe('held messages (spec 052 US1)', () => {
  it('US1.1 shows holds from every room and keeps them when one room fails', async () => {
    let fail = true;
    const { state } = reviewServer(
      {
        held: {
          r1: [heldOf({ findings: [{ kind: 'phone', label: '전화번호 가림' }] })],
          r2: [heldOf({ id: 'h2', room_id: 'r2', text: '장작은 두 묶음이면 돼요' })],
        },
      },
      {
        'GET /rooms/r2/held': () => (fail ? { status: 500 } : ok(state.held.r2)),
      },
    );
    renderAt(PATH);
    const card = await heldCard();
    expect(within(card).getByText('돗자리는 내가 챙길게요')).toBeVisible();
    expect(within(card).getByText('가족 모임')).toBeVisible();
    expect(within(card).getByText('전화번호 가림')).toHaveAttribute('data-variant', 'guard');
    expect(within(card).getByText(/까지 확인할 수 있어요/)).toBeVisible();
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent("'캠핑 친구들' 방의 보류된 메시지를 불러오지 못했어요.");
    expect(screen.queryByText('지금 확인할 것이 없어요.')).toBeNull();

    fail = false;
    press(alert, '다시 시도');
    expect(await screen.findByText('장작은 두 묶음이면 돼요')).toBeVisible();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('US1.2 approves once, removes the item and moves focus to the result', async () => {
    const { state, writes } = reviewServer(
      { held: { r1: [heldOf()] } },
      {
        'POST /rooms/r1/held/h1/approve': () => {
          state.held.r1 = [];
          return ok({ id: 'm1' });
        },
      },
    );
    renderAt(PATH);
    const card = await heldCard();
    press(card, '승인');
    press(card, '승인');
    const done = await screen.findByText('방에 보냈어요.');
    expect(done.closest('[role="status"]')).toHaveFocus();
    expect(screen.queryByText('돗자리는 내가 챙길게요')).toBeNull();
    expect(writes()).toEqual(['POST /rooms/r1/held/h1/approve']);
  });

  it('US1.2 rejects without posting', async () => {
    const { writes } = reviewServer(
      { held: { r1: [heldOf()] } },
      { 'POST /rooms/r1/held/h1/reject': () => ({ status: 204 }) },
    );
    renderAt(PATH);
    press(await heldCard(), '거절');
    expect(await screen.findByText('거절했어요. 방에 보내지 않았어요.')).toBeVisible();
    expect(await screen.findByText('지금 확인할 것이 없어요.')).toBeVisible();
    expect(writes()).toEqual(['POST /rooms/r1/held/h1/reject']);
  });

  it('US1.3 keeps a message that still reveals a private value and says what to do', async () => {
    reviewServer(
      {
        held: { r1: [heldOf({ findings: [{ kind: 'disclosure', label: '금액 비공개' }] })] },
      },
      { 'POST /rooms/r1/held/h1/approve': conflict('disclosure_remains') },
    );
    renderAt(PATH);
    const card = await heldCard();
    expect(within(card).getByRole('link', { name: '이 방의 공개 설정' })).toHaveAttribute(
      'href',
      '/rooms/r1/privacy',
    );
    press(card, '승인');
    expect(await within(card).findByRole('alert')).toHaveTextContent('그대로 보낼 수 없어요');
    expect(within(card).getByText('돗자리는 내가 챙길게요')).toBeVisible();
    expect(within(card).getByRole('button', { name: '수정' })).toBeEnabled();
  });

  it('US1.4 keeps the revised draft when it is held again, then posts the next one', async () => {
    const sent: unknown[] = [];
    reviewServer(
      { held: { r1: [heldOf()] } },
      {
        'POST /rooms/r1/held/h1/revise': (body) => {
          sent.push(body);
          return sent.length === 1 ? { status: 409, body: { reason: 'still_held' } } : ok({});
        },
      },
    );
    renderAt(PATH);
    const card = await heldCard();
    press(card, '수정');
    const field = within(card).getByRole('textbox', { name: '보낼 글' });
    await waitFor(() => expect(field).toHaveFocus());
    expect(field).toHaveValue('돗자리는 내가 챙길게요');
    fireEvent.change(field, { target: { value: '첫 번째 수정' } });
    press(card, '고쳐서 보내기');
    expect(await within(card).findByRole('alert')).toHaveTextContent('다시 고쳐 주세요');
    expect(field).toHaveValue('첫 번째 수정');
    fireEvent.change(field, { target: { value: '두 번째 수정' } });
    press(card, '고쳐서 보내기');
    expect(await screen.findByText('고친 글을 방에 보냈어요.')).toBeVisible();
    expect(sent).toEqual([{ text: '첫 번째 수정' }, { text: '두 번째 수정' }]);
  });

  it('US1.5 warns about hidden text from another room and never sends the marker', async () => {
    const { writes } = reviewServer({
      held: {
        r1: [
          heldOf({
            text: '그건 [다른 방 내용] 이래요',
            findings: [{ kind: 'other_room', label: '다른 방 내용' }],
          }),
        ],
      },
    });
    renderAt(PATH);
    const card = await heldCard();
    expect(within(card).getByText(/그대로 승인하면 가린 말도 함께 보내요/)).toBeVisible();
    press(card, '수정');
    press(card, '고쳐서 보내기');
    expect(await within(card).findByRole('alert')).toHaveTextContent('바꿔 주세요');
    expect(writes()).toEqual([]);
  });

  it('US1.6 reports a message that was already handled elsewhere', async () => {
    const { state } = reviewServer(
      { held: { r1: [heldOf()] } },
      {
        'POST /rooms/r1/held/h1/approve': () => {
          state.held.r1 = [];
          return conflict('not_pending')();
        },
      },
    );
    renderAt(PATH);
    press(await heldCard(), '승인');
    expect(await screen.findByText('기한이 지났거나 이미 처리한 메시지예요.')).toBeVisible();
    expect(screen.queryByRole('article')).toBeNull();
  });

  it('US1.6 asks the server again at the deadline and says the item left the list', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { state } = reviewServer({
      held: { r1: [heldOf({ expires_at: new Date(Date.now() + 60_000).toISOString() })] },
    });
    renderAt(PATH);
    await heldCard();
    state.held.r1 = [];
    await act(() => vi.advanceTimersByTimeAsync(61_000));
    expect(
      await screen.findByText('기한이 지났거나 이미 처리된 항목을 목록에서 뺐어요.'),
    ).toBeVisible();
    expect(screen.queryByRole('article')).toBeNull();
  });

  it.each([
    [true, '처리 결과를 확인하지 못했어요. 아직 목록에 있으니 다시 시도해 주세요.'],
    [false, '처리 결과를 확인하지 못했어요. 대화방에서 확인해 주세요.'],
  ])('US1.6 claims no result after a server error (still listed: %s)', async (listed, text) => {
    const { state } = reviewServer(
      { held: { r1: [heldOf()] } },
      {
        'POST /rooms/r1/held/h1/approve': () => {
          if (!listed) state.held.r1 = [];
          return { status: 500 };
        },
      },
    );
    renderAt(PATH);
    press(await heldCard(), '승인');
    expect(await screen.findByText(text)).toBeVisible();
    expect(screen.queryByText('방에 보냈어요.')).toBeNull();
  });
});
