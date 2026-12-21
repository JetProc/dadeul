import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { apiFetch } from '../api/http';
import { applyAppStyles, removeAppStyles } from '../test/app-styles';
import { RoomPrivacySettingsPage } from './RoomPrivacySettingsPage';

vi.mock('../api/http', () => ({ apiFetch: vi.fn() }));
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
    <QueryClientProvider client={new QueryClient()}>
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
      expect.objectContaining({ body: expect.objectContaining({ consent: true }) }),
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
