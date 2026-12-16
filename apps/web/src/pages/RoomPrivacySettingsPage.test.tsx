import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { apiFetch } from '../api/http';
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
  expect(await screen.findByLabelText('가능한 시간과 바쁜 시간만')).toBeChecked();
  expect(screen.getByLabelText('출발역 이름')).toBeChecked();
  for (const name of ['예산', '음식'])
    expect(within(screen.getByRole('group', { name })).getByLabelText('비공개')).toBeChecked();
  expect(screen.getByLabelText(/일정 요청/)).toBeChecked();
  fireEvent.click(screen.getByLabelText('전체 대화'));
  expect(screen.getByText(/모든 구성원/)).toBeVisible();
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
