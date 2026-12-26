import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { ApiError, apiFetch } from '../api/http';
import { applyAppStyles, removeAppStyles } from '../test/app-styles';
import { RoomPrivacySettingsPage } from './RoomPrivacySettingsPage';

vi.mock('../api/http', async (original) => ({
  ...(await original<typeof import('../api/http')>()),
  apiFetch: vi.fn(),
}));
function setup(banned = false) {
  vi.mocked(apiFetch)
    .mockReset()
    .mockResolvedValue({
      scope: 'schedule_signals',
      levels: { time: 'availability', location: 'station', food: 'none', budget: 'none' },
      canChangePolicy: !banned,
      fullRoomForbidden: banned,
    });
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter>
        <RoomPrivacySettingsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
it('names keyboard controls and requires consent before sending', async () => {
  setup();
  expect(await screen.findByLabelText('가능 여부만')).toBeChecked();
  expect(screen.getByLabelText('출발역 이름')).toBeChecked();
  for (const name of ['예산', '음식 취향'])
    expect(within(screen.getByRole('group', { name })).getByLabelText('비공개')).toBeChecked();
  expect(screen.getByLabelText(/일정 요청/)).toBeChecked();
  fireEvent.click(screen.getByLabelText('전체 대화'));
  expect(screen.getAllByText(/모든 구성원/).length).toBeGreaterThan(0);
  expect(screen.getByText('저장')).toBeDisabled();
  expect(apiFetch).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByLabelText(/동의/));
  fireEvent.submit(screen.getByRole('form'));
  await waitFor(() =>
    expect(apiFetch).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        body: { scope: 'full_room', expectedScope: 'schedule_signals', consent: true },
      }),
    ),
  );
  expect(screen.getByLabelText('전체 열람 금지')).toBeInTheDocument();
});
it('explains disabled full access without a member toggle', async () => {
  setup(true);
  expect(await screen.findByRole('radio', { name: '전체 대화' })).toBeDisabled();
  expect(screen.getByText(/금지되어/)).toBeVisible();
  expect(screen.queryByLabelText('전체 열람 금지')).toBeNull();
});

afterEach(removeAppStyles);

describe('RoomPrivacySettingsPage Stitch design (spec 034 US5)', () => {
  it('keeps the header and save bar sticky instead of overriding them to relative', async () => {
    setup();
    const save = await screen.findByText('저장');
    const bar = save.closest('.felt-strip') as HTMLElement;
    expect(bar).toBeInTheDocument();
    await applyAppStyles(bar, document.querySelector('header') as HTMLElement);
    expect(getComputedStyle(bar).position).toBe('sticky');
    expect(getComputedStyle(document.querySelector('header') as HTMLElement).position).toBe(
      'sticky',
    );
  });

  it('shows the room-style header, server protection banner, sketched fields and a sticky save bar', async () => {
    setup();
    // Sub-screen header matches the room header, not the tab-root large title (2026-12-21).
    const heading = await screen.findByRole('heading', { name: '이 방의 공개 설정' });
    expect(heading).toHaveClass('text-headline', 'font-semibold');
    expect(heading).not.toHaveClass('font-title');
    expect(screen.getByRole('link', { name: '대화로 돌아가기' })).toHaveClass('size-11');
    expect(await screen.findByText('비공개 정보는 AI에 전달되지 않아요')).toBeVisible();
    for (const label of ['가능 여부만', '출발역 이름', '정확한 금액', '좋아하거나 피하는 음식'])
      expect(screen.getAllByText(label).length).toBeGreaterThan(0);
    const save = screen.getByText('저장');
    expect(save).toHaveClass('min-h-12', 'rounded-action', 'bg-brand', 'text-on-brand');
    for (const fieldset of screen.getAllByRole('group')) {
      const controls = within(fieldset).queryAllByRole('radio');
      for (const control of controls) expect(control.closest('label')).toHaveClass('min-w-0');
    }
  });
});

describe('levels of shared memories (spec 040 US11.2, US11.7)', () => {
  const levels = { time: 'availability', location: 'station', favorites: 'none', health: 'none' };
  const context = { card: {}, memories: [], truncated: false };
  const names = ['좋아하는 것', '챙길 날', '심부름과 집안일', '연락과 말투'];

  function open({ on, connected = true }: { on: boolean; connected?: boolean }) {
    const sent: unknown[] = [];
    vi.mocked(apiFetch)
      .mockReset()
      .mockImplementation(async (path, init) => {
        if (path === '/auth/me') return { id: 'a', aiGate: { connected } };
        if (path === '/rooms/r1/privacy') {
          if (init?.method === 'POST') sent.push(init.body);
          return { scope: 'mentions', levels, canChangePolicy: false, fullRoomForbidden: false };
        }
        if (on && path === '/rooms/r1/privacy/ai-context')
          return { allowed: true, context, excluded: [], unconfirmed: [] };
        throw new ApiError(404, 'Not Found');
      });
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/rooms/r1/privacy']}>
          <Routes>
            <Route path="/rooms/:roomId/privacy" element={<RoomPrivacySettingsPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    return sent;
  }

  it('US11.2 offers four levels, private by default, and saves the chosen one', async () => {
    const sent = open({ on: true });
    for (const name of names)
      expect(
        within(await screen.findByRole('group', { name })).getByLabelText('비공개'),
      ).toBeChecked();
    fireEvent.click(
      within(screen.getByRole('group', { name: '좋아하는 것' })).getByLabelText('내 AI가 읽기'),
    );
    fireEvent.submit(screen.getByRole('form'));
    await waitFor(() =>
      expect(sent).toEqual([
        { levels: { favorites: 'shared' }, expectedLevels: { favorites: 'none' } },
      ]),
    );
  });

  it('US11.7 shows and sends none of them while the server has it switched off', async () => {
    const sent = open({ on: false });
    expect(await screen.findByRole('group', { name: '시간' })).toBeVisible();
    await waitFor(() => expect(apiFetch).toHaveBeenCalledWith('/rooms/r1/privacy/ai-context'));
    for (const name of names) expect(screen.queryByRole('group', { name })).toBeNull();
    expect(screen.queryByText(/공유한 기억|내 AI가 이 방에서 읽는 내용/)).toBeNull();
    expect(screen.getByText('저장')).toBeDisabled();
    fireEvent.click(screen.getByLabelText('제목까지'));
    fireEvent.submit(screen.getByRole('form'));
    await waitFor(() =>
      expect(sent).toEqual([
        { levels: { time: 'details' }, expectedLevels: { time: 'availability' } },
      ]),
    );
  });

  it('US11.8 does not open a level while the AI is disconnected', async () => {
    const sent = open({ on: true, connected: false });
    fireEvent.click(
      within(await screen.findByRole('group', { name: '챙길 날' })).getByLabelText('내 AI가 읽기'),
    );
    await waitFor(() => expect(screen.getByRole('button', { name: '저장' })).toBeDisabled());
    fireEvent.submit(screen.getByRole('form'));
    expect(sent).toEqual([]);
  });
});

it('keeps time private when another screen hid it before this budget edit', async () => {
  setup();
  await screen.findByLabelText('가능 여부만');
  const stored = { time: 'availability', budget: 'none' };
  function save(levels: Partial<typeof stored>) {
    Object.assign(stored, levels);
  }
  save({ time: 'none' });
  vi.mocked(apiFetch).mockImplementationOnce(async (_, init) => {
    if (!init) throw new Error('Missing save request');
    save((init.body as { levels: Partial<typeof stored> }).levels);
    return { scope: 'schedule_signals', levels: stored };
  });
  fireEvent.click(screen.getByLabelText('정확한 금액'));
  fireEvent.submit(screen.getByRole('form'));
  await waitFor(() => expect(stored.budget).toBe('amount'));
  expect(stored.time).toBe('none');
});

it('drops the stale room form on conflict even if the first reload fails', async () => {
  setup();
  fireEvent.click(await screen.findByLabelText('제목까지'));
  const current = { scope: 'mentions', levels: { time: 'details' } };
  vi.mocked(apiFetch)
    .mockRejectedValueOnce(new ApiError(409, 'Conflict'))
    .mockRejectedValueOnce(new ApiError(500, 'Failed'))
    .mockResolvedValueOnce(current)
    .mockResolvedValueOnce({ ...current, levels: { time: 'none' } });
  fireEvent.submit(screen.getByRole('form'));
  fireEvent.click(await screen.findByText('다시 시도'));
  expect(await screen.findByLabelText('제목까지')).toBeChecked();
  fireEvent.click(within(screen.getByRole('group', { name: '시간' })).getByLabelText('비공개'));
  fireEvent.submit(screen.getByRole('form'));
  await screen.findByText('저장했어요.');
  expect(apiFetch).toHaveBeenLastCalledWith(expect.anything(), {
    method: 'POST',
    body: { levels: { time: 'none' }, expectedLevels: { time: 'details' } },
  });
});
