import { screen } from '@testing-library/react';
import { createMockRoomApi } from '../api';
import { renderAt } from '../test/render-chat';

describe('ChatListPage', () => {
  it('lists rooms with member counts, last message and a link into the room', async () => {
    renderAt('/');
    expect(screen.getByRole('heading', { name: '채팅' })).toBeInTheDocument();
    const link = await screen.findByRole('link', { name: /대학 동기/ });
    expect(link).toHaveAttribute('href', '/rooms/r_classmates');
    expect(link).toHaveTextContent('멤버 4명 · AI 4개');
    expect(link).toHaveTextContent('다음 주 저녁 후보');
    expect(screen.getByRole('link', { name: /등산 모임/ })).toHaveTextContent('물 챙겨 와');
  });

  it('shows an empty state when there are no rooms', async () => {
    const api = { ...createMockRoomApi(), listRooms: async () => [] };
    renderAt('/', api);
    expect(await screen.findByText('아직 채팅방이 없어요')).toBeInTheDocument();
  });
});
