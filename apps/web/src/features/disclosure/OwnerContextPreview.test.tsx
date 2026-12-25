import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { RoomPrivacySettingsPage } from '../../pages/RoomPrivacySettingsPage';
import { mockApi } from '../../test/fetch-mock';
import type { OwnerContextView } from './use-owner-context';

const PATH = '/rooms/r1/privacy';
const TITLE = '내 AI가 이 방에서 읽는 내용';
// Local times, so the expected words do not depend on the time zone of the test machine.
const at = (day: number, hour: number) => new Date(2026, 11, day, hour).toISOString();
// Synthetic values in the shape `context.read` gives.
const context: OwnerContextView['context'] = {
  card: {
    food: { avoid: ['오이'], like: ['국수'] },
    time: {
      available: [{ start: at(26, 18), end: at(26, 21), status: 'tentative' }],
      busy: [{ start: at(27, 9), end: at(27, 10), title: '합성 일정' }],
    },
    location: { station: '서울역' },
    budget: { per_person_max: 30000 },
    tastes: { like: ['산책'], dislike: ['소음'] },
    routines: [{ days: [2, 4], start: '19:00', end: '21:00' }],
    remember: [{ text: '우산 챙기기', due: '2026-12-28' }],
  },
  memories: [{ topic: 'favorites', text: '보라색' }],
  truncated: false,
};
const empty = { card: {}, memories: [], truncated: false };
const time = { item: 'time' as const, level: 'availability' };
const location = { item: 'location' as const, level: 'station' };
const view = (over: Partial<OwnerContextView> = {}): OwnerContextView => ({
  allowed: true,
  context,
  excluded: [],
  unconfirmed: [],
  ...over,
});

function open(
  read: () => { status: number; body?: unknown },
  {
    connected = true,
    confirm = () => ({ status: 200, body: view() }),
  }: {
    connected?: boolean;
    confirm?: (body: unknown) => { status: number; body?: unknown };
  } = {},
) {
  const confirmed: unknown[] = [];
  const fetch = mockApi({
    'GET /auth/me': () => ({ status: 200, body: { id: 'a', aiGate: { connected } } }),
    [`GET ${PATH}`]: () => ({
      status: 200,
      body: {
        scope: 'mentions',
        levels: { time: 'availability', location: 'station' },
        canChangePolicy: false,
        fullRoomForbidden: false,
      },
    }),
    [`POST ${PATH}`]: (body) => ({
      status: 200,
      body: {
        scope: 'mentions',
        canChangePolicy: false,
        fullRoomForbidden: false,
        ...(body as object),
      },
    }),
    [`GET ${PATH}/ai-context`]: read,
    [`POST ${PATH}/ai-context/confirm`]: (body) => {
      confirmed.push(body);
      return confirm(body);
    },
    'GET /rooms/r1/ai-access': () => ({ status: 200, body: { room_id: 'r1', allowed: false } }),
    'PUT /rooms/r1/ai-access': () => ({ status: 200, body: { room_id: 'r1', allowed: true } }),
  });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[PATH]}>
        <Routes>
          <Route path="/rooms/:roomId/privacy" element={<RoomPrivacySettingsPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  const reads = () =>
    fetch.mock.calls.filter(([url]) => new URL(String(url)).pathname === `${PATH}/ai-context`)
      .length;
  return { confirmed, reads };
}
const section = () => screen.findByRole('region', { name: TITLE });
const confirmButtons = () => screen.getAllByRole('button', { name: '내 AI가 읽게 하기' });

describe('what my AI reads in this room (spec 041 US7.12)', () => {
  it('shows every value the server gives, and nothing else to confirm', async () => {
    open(() => ({ status: 200, body: view() }));
    const box = await section();
    expect(within(box).getByText('저장된 설정 기준이에요. 내가 연결한 AI만 읽어요.')).toBeVisible();
    expect(
      within(box)
        .getAllByRole('listitem')
        .map((line) => line.textContent),
    ).toEqual([
      '피하는 음식: 오이',
      '좋아하는 음식: 국수',
      '아마 가능: 12월 26일 (토) 오후 6:00부터 오후 9:00까지',
      '바쁨: 12월 27일 (일) 오전 9:00부터 오전 10:00까지, 합성 일정',
      '서울역',
      '한 사람에 30,000원까지',
      '좋아하는 것: 산책',
      '피하는 것: 소음',
      '화, 목 19:00부터 21:00까지',
      '우산 챙기기 (2026-12-28)',
      '좋아하는 것: 보라색',
    ]);
    expect(within(box).queryByText(/내 AI도 읽게 할까요|일부만|보내지 않아요/)).toBeNull();
  });

  it('says when there is nothing to read, and when this room does not allow my AI', async () => {
    const { reads } = open(() => ({ status: 200, body: view({ allowed: false, context: empty }) }));
    const box = await section();
    expect(within(box).getByText('지금은 읽을 내용이 없어요.')).toBeVisible();
    expect(within(box).getByText('이 방에서 내 AI를 허용하면 읽을 수 있어요.')).toBeVisible();
    fireEvent.click(await screen.findByRole('checkbox', { name: /이 방에서 내 AI 허용/ }));
    await waitFor(() => expect(reads()).toBe(2));
  });

  it('names what the check left out, and says when only a part fits', async () => {
    open(() => ({
      status: 200,
      body: view({
        context: { ...context, truncated: true },
        excluded: [
          { item: 'remember', count: 1 },
          { item: 'memory', count: 2 },
        ],
      }),
    }));
    const box = await section();
    expect(
      within(box).getByText('링크, 연락처, 주소나 지시처럼 보이는 내용이 있어 보내지 않아요.'),
    ).toBeVisible();
    expect(within(box).getByText('기억해 둘 일 1개, 공유한 기억 2개')).toBeVisible();
    expect(within(box).getByText('내용이 많아 일부만 읽어요.')).toBeVisible();
  });

  it('reports a failed read after one that worked, and tries again', async () => {
    let status = 200;
    open(() => ({ status, body: view() }));
    await section();
    status = 500;
    fireEvent.click(await screen.findByRole('checkbox', { name: /이 방에서 내 AI 허용/ }));
    const alert = (await screen.findByText('불러오지 못했어요.')).parentElement as HTMLElement;
    status = 200;
    fireEvent.click(within(alert).getByRole('button', { name: '다시 시도' }));
    expect(await screen.findByText('피하는 음식: 오이')).toBeVisible();
  });

  it('US7.9 draws nothing when the first read fails, as the server may have it off', async () => {
    const { reads } = open(() => ({ status: 503, body: {} }));
    expect(await screen.findByRole('form', { name: '내 공개 설정' })).toBeVisible();
    await waitFor(() => expect(reads()).toBe(1));
    // Wait for the answer itself, not only for the request.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByText(TITLE)).toBeNull();
    expect(screen.queryByText('불러오지 못했어요.')).toBeNull();
  });

  it('US7.9 draws nothing while the server has it switched off', async () => {
    const { reads } = open(() => ({ status: 404, body: { message: 'Not Found' } }));
    expect(await screen.findByRole('form', { name: '내 공개 설정' })).toBeVisible();
    await waitFor(() => expect(reads()).toBe(1));
    expect(screen.queryByText(TITLE)).toBeNull();
  });
});

describe('confirming items that were open by default (spec 041 US7.14)', () => {
  it('confirms one item at a time and stops asking about it', async () => {
    const { confirmed } = open(
      () => ({ status: 200, body: view({ context: empty, unconfirmed: [time, location] }) }),
      { confirm: () => ({ status: 200, body: view({ unconfirmed: [location] }) }) },
    );
    expect(await screen.findByRole('heading', { name: '내 AI도 읽게 할까요?' })).toBeVisible();
    expect(screen.getByText('시간: 가능 여부만')).toBeVisible();
    const [first] = confirmButtons();
    expect(first).toHaveAccessibleDescription('시간: 가능 여부만');
    fireEvent.click(first as HTMLElement);
    const done = await screen.findByText('이제 내 AI가 이 방에서 읽을 수 있어요.');
    expect(done).toHaveFocus();
    expect(confirmed).toEqual([time]);
    expect(screen.queryByText('시간: 가능 여부만')).toBeNull();
    expect(screen.getByText('출발지: 출발역 이름')).toBeVisible();
  });

  it('stops saying my AI can read an item once it is made private', async () => {
    let answer = view({ unconfirmed: [time] });
    open(() => ({ status: 200, body: answer }), {
      confirm: () => ({ status: 200, body: view() }),
    });
    await section();
    fireEvent.click(confirmButtons()[0] as HTMLElement);
    expect(await screen.findByText('이제 내 AI가 이 방에서 읽을 수 있어요.')).toBeVisible();
    answer = view({ context: empty });
    const levels = within(screen.getByRole('group', { name: '시간' }));
    fireEvent.click(levels.getByRole('radio', { name: '비공개' }));
    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    expect(await screen.findByText('지금은 읽을 내용이 없어요.')).toBeVisible();
    expect(screen.queryByText('이제 내 AI가 이 방에서 읽을 수 있어요.')).toBeNull();
  });

  it('does not say my AI can read now while this room does not allow it', async () => {
    open(
      () => ({ status: 200, body: view({ allowed: false, context: empty, unconfirmed: [time] }) }),
      { confirm: () => ({ status: 200, body: view({ allowed: false }) }) },
    );
    await section();
    fireEvent.click(confirmButtons()[0] as HTMLElement);
    expect(
      await screen.findByText('저장했어요. 이 방에서 내 AI를 허용하면 읽을 수 있어요.'),
    ).toBeVisible();
  });

  it.each([
    [409, { message: 'level_changed' }, '공개 설정이 바뀌었어요. 다시 확인해 주세요.'],
    [403, { error: 'ai_connection_required' }, 'AI를 다시 연결하면 확인할 수 있어요.'],
    [500, {}, '저장하지 못했어요. 다시 시도해 주세요.'],
  ])('reports a refused confirmation (%i) and reads again', async (status, body, text) => {
    const { reads } = open(() => ({ status: 200, body: view({ unconfirmed: [time] }) }), {
      confirm: () => ({ status, body }),
    });
    await section();
    fireEvent.click(confirmButtons()[0] as HTMLElement);
    expect(await screen.findByText(text)).toBeVisible();
    await waitFor(() => expect(reads()).toBe(2));
    expect(confirmButtons()).toHaveLength(1);
  });

  it('blocks confirming while the AI is disconnected', async () => {
    const { confirmed } = open(() => ({ status: 200, body: view({ unconfirmed: [time] }) }), {
      connected: false,
    });
    expect(await screen.findByText('AI를 다시 연결하면 확인할 수 있어요.')).toBeVisible();
    expect(confirmButtons()[0]).toBeDisabled();
    expect(confirmed).toEqual([]);
  });
});
