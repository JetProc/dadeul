import { fireEvent, screen, waitFor } from '@testing-library/react';
import { mockApi } from '../test/fetch-mock';
import { renderAt } from '../test/render';

const disconnected = {
  id: 'u1',
  displayName: '민지',
  email: null,
  aiGate: { connected: false, activeGrantCount: 0 },
};
const room = { id: 'r1', name: '가족 모임' };
const privacy = {
  scope: 'schedule_signals',
  levels: { time: 'availability', location: 'station', food: 'none', budget: 'none' },
  canChangePolicy: true,
  fullRoomForbidden: false,
};

describe('read-only privacy and situation card (spec 046 US4.2)', () => {
  it('allows narrowing privacy/policy while blocking widening when disconnected', async () => {
    let fullRoomForbidden = false;
    const fetch = mockApi({
      'GET /auth/me': () => ({ status: 200, body: disconnected }),
      'GET /agent-connections': () => ({ status: 200, body: [] }),
      'GET /rooms': () => ({ status: 200, body: [room] }),
      'GET /rooms/r1/privacy': () => ({
        status: 200,
        body: { ...privacy, fullRoomForbidden },
      }),
      'GET /rooms/r1/ai-access': () => ({
        status: 200,
        body: { room_id: 'r1', allowed: false },
      }),
      'POST /rooms/r1/privacy': () => ({ status: 200, body: privacy }),
      'POST /rooms/r1/policy': (body) => {
        fullRoomForbidden = (body as { fullRoomForbidden: boolean }).fullRoomForbidden;
        return {
          status: 200,
          body: { ...privacy, fullRoomForbidden, canChangePolicy: true },
        };
      },
    });
    renderAt('/rooms/r1/privacy');
    expect(await screen.findByRole('heading', { name: '이 방의 공개 설정' })).toBeVisible();
    fireEvent.click(await screen.findByLabelText('전체 대화'));
    expect(screen.getByRole('button', { name: '저장' })).toBeDisabled();

    fireEvent.click(screen.getByLabelText('나와 내 AI를 멘션한 메시지만'));
    expect(screen.getByRole('button', { name: '저장' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    await waitFor(() =>
      expect(
        fetch.mock.calls.some(
          ([url, init]) =>
            String(url).endsWith('/rooms/r1/privacy') &&
            init?.method === 'POST' &&
            JSON.parse(String(init.body)).scope === 'mentions',
        ),
      ).toBe(true),
    );

    const policy = screen.getByLabelText('전체 열람 금지');
    expect(policy).toBeEnabled();
    fireEvent.click(policy);
    await waitFor(() =>
      expect(
        fetch.mock.calls.some(
          ([url, init]) =>
            String(url).endsWith('/rooms/r1/policy') &&
            init?.method === 'POST' &&
            JSON.parse(String(init.body)).fullRoomForbidden === true,
        ),
      ).toBe(true),
    );
  });

  it('disables situation card saves but keeps deleting the card allowed', async () => {
    const fetch = mockApi({
      'GET /auth/me': () => ({ status: 200, body: disconnected }),
      'GET /agent-connections': () => ({ status: 200, body: [] }),
      'GET /rooms': () => ({ status: 200, body: [room] }),
      'GET /rooms/r1/cards/mine': () => ({
        status: 200,
        body: { card: { remember: [{ text: '서버 기억' }] } },
      }),
      'DELETE /rooms/r1/cards/mine': () => ({ status: 204 }),
    });
    renderAt('/rooms/r1/situation-card');
    expect(await screen.findByText('AI 연결이 끊겨 지금은 읽기만 할 수 있어요.')).toBeVisible();
    const field = await screen.findByRole('textbox', { name: '기억해 둘 일' });
    expect(field).toBeDisabled();
    expect(screen.getByRole('button', { name: '저장' })).toBeDisabled();
    const remove = screen.getByRole('button', { name: '카드 지우기' });
    expect(remove).toBeEnabled();
    fireEvent.click(remove);
    await waitFor(() =>
      expect(
        fetch.mock.calls.some(
          ([url, init]) =>
            String(url).endsWith('/rooms/r1/cards/mine') && init?.method === 'DELETE',
        ),
      ).toBe(true),
    );
  });
});
