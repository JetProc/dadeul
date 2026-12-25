import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Link, MemoryRouter, Route, Routes } from 'react-router';
import { apiFetch } from '../api/http';
import { SituationCardPage } from './SituationCardPage';

const identity = vi.hoisted(() => ({ ownerId: 'owner-a' }));
vi.mock('../api/auth', () => ({ useMe: () => ({ data: { id: identity.ownerId } }) }));
vi.mock('../api/http', () => ({ apiFetch: vi.fn() }));

const view = (text: string) => ({ card: { remember: [{ text }] } });
const field = () => screen.getByRole('textbox', { name: '기억해 둘 일' });

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const tree = () => (
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/rooms/one/situation-card']}>
        <Link to="/rooms/two/situation-card">두 번째 방</Link>
        <Routes>
          <Route path="/rooms/:roomId/situation-card" element={<SituationCardPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
  const result = render(tree());
  return { client, rerender: () => result.rerender(tree()) };
}

beforeEach(() => {
  identity.ownerId = 'owner-a';
  vi.mocked(apiFetch).mockReset();
});

it('keeps unsaved input when a background request fetches a different card snapshot', async () => {
  vi.mocked(apiFetch)
    .mockResolvedValueOnce(view('서버 기억'))
    .mockResolvedValueOnce(view('백그라운드 기억'));
  const { client } = setup();
  await waitFor(() => expect(field()).toHaveValue('서버 기억'));
  fireEvent.change(field(), { target: { value: '저장 전 편집 내용' } });
  await act(() => client.invalidateQueries({ queryKey: ['situation-card'] }));
  expect(apiFetch).toHaveBeenCalledTimes(2);
  await waitFor(() =>
    expect(client.getQueriesData({ queryKey: ['situation-card'] })[0]?.[1]).toEqual(
      view('백그라운드 기억'),
    ),
  );
  expect(field()).toHaveValue('저장 전 편집 내용');
});

it('does not reuse the previous owner or room draft after switching contexts', async () => {
  let release: (value: ReturnType<typeof view>) => void = () => {};
  vi.mocked(apiFetch)
    .mockResolvedValueOnce(view('첫 소유자 카드'))
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    )
    .mockResolvedValueOnce(view('다른 방 카드'));
  const { rerender } = setup();
  await waitFor(() => expect(field()).toHaveValue('첫 소유자 카드'));
  fireEvent.change(field(), { target: { value: '첫 소유자 편집' } });
  identity.ownerId = 'owner-b';
  rerender();
  expect(screen.queryByRole('textbox', { name: '기억해 둘 일' })).not.toBeInTheDocument();
  await act(async () => release(view('둘째 소유자 카드')));
  await waitFor(() => expect(field()).toHaveValue('둘째 소유자 카드'));
  fireEvent.change(field(), { target: { value: '저장 안 한 첫 방 입력' } });
  fireEvent.click(screen.getByRole('link', { name: '두 번째 방' }));
  await waitFor(() => expect(field()).toHaveValue('다른 방 카드'));
});

it('shows a saved time window by day and minute, without seconds (N4)', async () => {
  vi.mocked(apiFetch).mockResolvedValueOnce({
    card: {
      availability: [
        {
          // Local 14:00–18:00, so the label is the same in every test time zone.
          start: new Date(2026, 11, 26, 14).toISOString(),
          end: new Date(2026, 11, 26, 18).toISOString(),
          status: 'free',
        },
      ],
    },
  });
  setup();
  expect(await screen.findByText('12월 26일 (토) 오후 2:00 ~ 오후 6:00')).toBeVisible();
  expect(screen.queryByText(/:00:00/)).not.toBeInTheDocument();
});
