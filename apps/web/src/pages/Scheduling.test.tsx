import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { createMockRoomApi } from '../api';
import { applyAppStyles, removeAppStyles } from '../test/app-styles';
import { renderAt } from '../test/render-chat';

afterEach(removeAppStyles);

describe('scheduling cards in a room (spec 017 FR-007)', () => {
  it('keeps both kinds of vote card rows free of felt textures in a chat room (038 FR-020)', async () => {
    const api = createMockRoomApi();
    await api.createRequest('r_classmates', {
      title: '검증용 약속',
      date_from: '2026-12-20',
      date_to: '2026-12-21',
      duration_minutes: 60,
      time_zone: 'Asia/Seoul',
    });
    const { container } = renderAt('/rooms/r_classmates', api);
    const cards = await Promise.all([
      screen.findByRole('region', { name: /다음 주 저녁 후보/ }),
      screen.findByRole('region', { name: /검증용 약속/ }),
    ]);
    await applyAppStyles(container);
    for (const card of cards) {
      for (const row of within(card).getAllByRole('listitem')) {
        expect(getComputedStyle(row).backgroundImage || 'none').toBe('none');
      }
    }
  });

  it('creates a request, votes, confirms, approves and offers the ICS file', async () => {
    renderAt('/rooms/r_club');
    fireEvent.click(await screen.findByRole('button', { name: '약속 잡기' }));
    const form = screen.getByRole('form', { name: '약속 잡기' });
    fireEvent.change(screen.getByLabelText('무엇을 할까요'), { target: { value: '저녁 모임' } });
    fireEvent.submit(form);

    const card = await screen.findByRole('region', { name: /저녁 모임/ });
    expect(card).toHaveTextContent('투표 중');
    fireEvent.click(screen.getAllByRole('button', { name: '투표' }).at(0) as HTMLElement);
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '투표함' })).toHaveAttribute(
        'aria-pressed',
        'true',
      ),
    );

    fireEvent.click(screen.getAllByRole('button', { name: '확정' }).at(0) as HTMLElement);
    await waitFor(() => expect(screen.getAllByText(/확정됨/).length).toBeGreaterThan(0));
    fireEvent.click((await screen.findAllByRole('button', { name: '승인' })).at(0) as HTMLElement);
    expect(
      (await screen.findAllByRole('button', { name: '캘린더 파일(ICS) 받기' })).length,
    ).toBeGreaterThan(0);
  });

  it('rejects an empty title without creating a request', async () => {
    const { api } = renderAt('/rooms/r_club');
    const spy = vi.spyOn(api, 'createRequest');
    fireEvent.click(await screen.findByRole('button', { name: '약속 잡기' }));
    fireEvent.submit(screen.getByRole('form', { name: '약속 잡기' }));
    expect(
      await within(screen.getByRole('form', { name: '약속 잡기' })).findByRole('alert'),
    ).toHaveTextContent('제목과 날짜를 확인해 주세요.');
    expect(spy).not.toHaveBeenCalled();
  });
});
