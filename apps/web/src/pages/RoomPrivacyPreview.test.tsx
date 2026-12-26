import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { privacyKey } from '../features/disclosure/fields';
import { mockApi } from '../test/fetch-mock';
import { RoomPrivacySettingsPage } from './RoomPrivacySettingsPage';

const cell = (text: string | null, source = 'saved', pending: string | null = null) => ({
  text,
  source,
  pending,
});
const hidden = cell(null);
// Synthetic sentences. The screen must show exactly what the server returned.
const items = {
  time: {
    none: hidden,
    availability: cell('26일 저녁 가능'),
    details: cell('26일 저녁 가능', 'saved', 'card_save'),
  },
  location: { none: hidden, station: cell('서울역 근처', 'example') },
  budget: { none: hidden, amount: cell('3만 원까지') },
  food: { none: hidden, preferences: cell('국수를 좋아해요') },
  tastes: { none: hidden, preferences: cell(null, 'saved', 'agent_update') },
  routines: { none: hidden, summary: cell('화요일 저녁') },
  remember: { none: hidden, shared: cell('우산 챙기기') },
};
const privacy = {
  scope: 'schedule_signals',
  levels: { time: 'availability', location: 'none', budget: 'none', food: 'none' },
  canChangePolicy: false,
  fullRoomForbidden: false,
};

function renderPage(client: QueryClient) {
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/rooms/r1/privacy']}>
        <Routes>
          <Route path="/rooms/:roomId/privacy" element={<RoomPrivacySettingsPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
function open(preview: () => { status: number; body?: unknown }) {
  const fetch = mockApi({
    'GET /rooms/r1/privacy': () => ({ status: 200, body: privacy }),
    'GET /rooms/r1/privacy/preview': preview,
    'POST /rooms/r1/privacy': (body) => ({
      status: 200,
      body: { ...privacy, levels: (body as { levels: object }).levels },
    }),
  });
  const client = new QueryClient();
  renderPage(client);
  const calls = (method: string, path: string) =>
    fetch.mock.calls.filter(
      ([url, init]) => new URL(String(url)).pathname === path && (init?.method ?? 'GET') === method,
    ).length;
  return { calls, client };
}
const row = (item: string) => document.querySelector(`[data-item="${item}"]`) as HTMLElement;
const pick = (group: string, level: string) =>
  fireEvent.click(within(screen.getByRole('group', { name: group })).getByLabelText(level));

describe('disclosure preview (spec 051 US1)', () => {
  it('US1.1 shows all seven items at their saved levels', async () => {
    open(() => ({ status: 200, body: { items } }));
    expect(
      await screen.findByRole('heading', { name: '이 방 사람들에게 최대 이만큼 보여요' }),
    ).toBeVisible();
    await screen.findByText('26일 저녁 가능');
    expect(screen.getByText(/이보다 적게 보일 수 있어요/)).toBeVisible();
    expect(document.querySelectorAll('[data-item]')).toHaveLength(7);
    for (const item of ['location', 'budget', 'food', 'tastes', 'routines', 'remember'])
      expect(row(item)).toHaveTextContent('보이지 않아요');
    expect(screen.queryByText('저장 전')).toBeNull();
  });

  it('US1.2 changes the sentence at once without any request, and undoes the unsaved mark', async () => {
    const { calls } = open(() => ({ status: 200, body: { items } }));
    await screen.findByText('26일 저녁 가능');
    pick('예산', '정확한 금액');
    expect(row('budget')).toHaveTextContent('3만 원까지');
    expect(row('budget')).toHaveTextContent('저장 전');
    expect(row('time')).not.toHaveTextContent('저장 전');
    expect(screen.getByRole('heading', { name: '저장하면 최대 이만큼 보여요' })).toBeVisible();
    pick('예산', '비공개');
    expect(screen.queryByText('저장 전')).toBeNull();
    expect(calls('POST', '/rooms/r1/privacy')).toBe(0);
    expect(calls('GET', '/rooms/r1/privacy/preview')).toBe(1);
  });

  it('saves only the levels it can change, not every level the server returned', async () => {
    const sent: unknown[] = [];
    const levels = { ...privacy.levels, tastes: 'none', routines: 'none', remember: 'none' };
    const stored = { ...levels, favorites: 'none', dates: 'none', errands: 'none' };
    mockApi({
      'GET /rooms/r1/privacy': () => ({
        status: 200,
        body: { ...privacy, levels: { ...stored, contact: 'none', health: 'none' } },
      }),
      'POST /rooms/r1/privacy': (body) => {
        sent.push(body);
        return { status: 200, body: privacy };
      },
    });
    renderPage(new QueryClient());
    fireEvent.click(
      within(await screen.findByRole('group', { name: '시간' })).getByLabelText('비공개'),
    );
    fireEvent.submit(screen.getByRole('form'));
    await waitFor(() =>
      expect(sent).toEqual([
        { levels: { time: 'none' }, expectedLevels: { time: 'availability' } },
      ]),
    );
  });

  it('US1.4 and US1.5 mark examples and explain what a wider level waits for', async () => {
    open(() => ({ status: 200, body: { items } }));
    await screen.findByText('26일 저녁 가능');
    expect(screen.queryByText('예시')).toBeNull();
    pick('출발지', '출발역 이름');
    expect(row('location')).toHaveTextContent('서울역 근처예시');
    pick('시간', '제목까지');
    expect(row('time')).toHaveTextContent('내 사정 카드를 다시 저장하면');
    pick('취향', '좋아하거나 피하는 것');
    expect(row('tastes')).toHaveTextContent('아직 보이지 않아요');
    expect(row('tastes')).toHaveTextContent('내 AI가 정보를 새로 보내면');
  });

  it('US1.7 invents nothing when the preview fails, and saving still works', async () => {
    let status = 500;
    const { calls } = open(() => ({ status, body: { items } }));
    expect(await screen.findByText(/미리보기를 불러오지 못했어요/)).toBeVisible();
    expect(document.querySelector('[data-item]')).toBeNull();
    pick('예산', '정확한 금액');
    fireEvent.submit(screen.getByRole('form'));
    await waitFor(() => expect(calls('POST', '/rooms/r1/privacy')).toBe(1));
    status = 200;
    // The remounted form reads again on its own; retry only once that read has failed too.
    const alert = (await screen.findByText(/미리보기를 불러오지 못했어요/)).parentElement;
    fireEvent.click(within(alert as HTMLElement).getByRole('button', { name: '다시 시도' }));
    expect(await screen.findByText('3만 원까지')).toBeVisible();
  });

  it('US1.7 replaces an earlier preview with the error when reading it again fails', async () => {
    let status = 200;
    const { calls, client } = open(() => ({ status, body: { items } }));
    expect(await screen.findByText('26일 저녁 가능')).toBeVisible();
    status = 500;
    await client.invalidateQueries({ queryKey: [...privacyKey('r1'), 'preview'] });
    const alert = (await screen.findByText(/미리보기를 불러오지 못했어요/)).parentElement;
    expect(calls('GET', '/rooms/r1/privacy/preview')).toBe(2);
    expect(document.querySelector('[data-item]')).toBeNull();
    status = 200;
    fireEvent.click(within(alert as HTMLElement).getByRole('button', { name: '다시 시도' }));
    expect(await screen.findByText('26일 저녁 가능')).toBeVisible();
  });
});
