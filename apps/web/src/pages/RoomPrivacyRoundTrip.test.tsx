import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
// The server's privacy-settings e2e spec checks both halves of this file against the real server.
import roundTrip from '../../../../packages/room-protocol/fixtures/room-privacy.json';
import { mockApi } from '../test/fetch-mock';
import { RoomPrivacySettingsPage } from './RoomPrivacySettingsPage';

// What a server with the owner context switched on answers (spec 041 US7).
const ownerContext = {
  allowed: true,
  context: { card: {}, memories: [], truncated: false },
  excluded: [],
  unconfirmed: [],
};

it.each([
  ['off', 404, {}, roundTrip.save],
  ['on', 200, ownerContext, roundTrip.saveWithSharedMemories],
])('saves what a server accepts, owner context %s (010 FR-006)', async (_, status, body, save) => {
  const sent: unknown[] = [];
  mockApi({
    'GET /rooms/r1/privacy': () => ({ status: 200, body: roundTrip.response }),
    'GET /rooms/r1/privacy/ai-context': () => ({ status, body }),
    'POST /rooms/r1/privacy': (body) => {
      sent.push(body);
      return { status: 200, body: roundTrip.response };
    },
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
  if (status === 200) {
    fireEvent.click(
      within(await screen.findByRole('group', { name: '좋아하는 것' })).getByLabelText(
        '내 AI가 읽기',
      ),
    );
  } else fireEvent.click(await screen.findByLabelText('정확한 금액'));
  fireEvent.submit(await screen.findByRole('form'));
  await waitFor(() => expect(sent).toEqual([save]));
});
