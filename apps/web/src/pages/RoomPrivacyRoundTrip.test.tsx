import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
// The server's privacy-settings e2e spec checks both halves of this file against the real server.
import roundTrip from '../../../../packages/room-protocol/fixtures/room-privacy.json';
import { mockApi } from '../test/fetch-mock';
import { RoomPrivacySettingsPage } from './RoomPrivacySettingsPage';

it('saves what the server returned as a request the server accepts (spec 010 FR-006)', async () => {
  const sent: unknown[] = [];
  mockApi({
    'GET /rooms/r1/privacy': () => ({ status: 200, body: roundTrip.response }),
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
  fireEvent.submit(await screen.findByRole('form'));
  await waitFor(() => expect(sent).toEqual([roundTrip.save]));
});
