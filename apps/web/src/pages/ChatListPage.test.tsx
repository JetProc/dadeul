import { screen } from '@testing-library/react';
import { mockApi } from '../test/fetch-mock';
import { renderAt } from '../test/render';

describe('ChatListPage', () => {
  it('shows the chat list header and an empty state', async () => {
    mockApi({
      'GET /auth/me': () => ({ status: 200, body: { id: 'u1', displayName: '민지', email: null } }),
    });
    renderAt('/');
    expect(await screen.findByRole('heading', { name: '채팅' })).toBeInTheDocument();
    expect(await screen.findByText('아직 채팅방이 없어요')).toBeInTheDocument();
  });
});
