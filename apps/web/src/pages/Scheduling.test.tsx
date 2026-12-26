import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createMockRoomApi, RoomApiProvider } from '../api';
import { RequestForm } from '../components/RequestForm';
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
    await screen.findByText('검증용 약속');
    const cards = [
      screen.getByRole('region', { name: /다음 주 저녁 후보/ }),
      screen.getByRole('region', { name: /검증용 약속/ }),
    ];
    await applyAppStyles(container);
    for (const card of cards) {
      for (const row of within(card).getAllByRole('listitem')) {
        expect(getComputedStyle(row).backgroundImage || 'none').toBe('none');
      }
    }
  });

  it('omits the plus button on the room composer until attachment tools exist', async () => {
    renderAt('/rooms/r_club');
    await screen.findByRole('textbox', { name: '메시지 입력' });
    expect(screen.queryByRole('button', { name: '약속 잡기' })).not.toBeInTheDocument();
  });

  it('opens the scheduling sheet without stealing focus from the title input', () => {
    const api = createMockRoomApi();
    const create = vi.spyOn(api, 'createRequest');
    const onDone = vi.fn();
    render(
      <RoomApiProvider api={api}>
        <RequestForm roomId="r_club" onDone={onDone} />
      </RoomApiProvider>,
    );
    const sheet = within(screen.getByRole('dialog', { name: '약속 잡기' }));
    expect(sheet.getByLabelText('무엇을 할까요')).not.toHaveFocus();
    expect(sheet.getByRole('button', { name: '후보 찾기' })).toBeDisabled();
    expect(sheet.getByRole('radio', { name: '2시간' })).toBeChecked();
    expect(sheet.getByRole('switch')).toBeChecked();
    fireEvent.click(sheet.getByRole('button', { name: '닫기' }));
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(create).not.toHaveBeenCalled();
  });

  it('submits the selected duration and keeps the form open for a retry', async () => {
    const api = createMockRoomApi();
    const create = vi.spyOn(api, 'createRequest').mockRejectedValueOnce(new Error('offline'));
    render(
      <RoomApiProvider api={api}>
        <RequestForm roomId="r_club" onDone={vi.fn()} />
      </RoomApiProvider>,
    );
    const sheet = within(screen.getByRole('dialog', { name: '약속 잡기' }));
    fireEvent.change(sheet.getByLabelText('무엇을 할까요'), { target: { value: '산책' } });
    fireEvent.click(sheet.getByRole('radio', { name: '90분' }));
    fireEvent.click(sheet.getByRole('switch'));
    fireEvent.click(sheet.getByRole('button', { name: '후보 찾기' }));
    expect(await sheet.findByRole('alert')).toBeVisible();
    expect(create.mock.calls[0]?.[1]).toMatchObject({ duration_minutes: 90, title: '산책' });
    expect(create.mock.calls[0]?.[1]).not.toHaveProperty('window');
    expect(sheet.getByLabelText('무엇을 할까요')).toHaveValue('산책');
  });

  it('creates a request, votes, confirms, approves and offers the ICS file', async () => {
    const { api } = renderAt('/rooms/r_club');
    await screen.findByRole('textbox', { name: '메시지 입력' });
    await api.createRequest('r_club', {
      title: '저녁 모임',
      date_from: '2026-12-21',
      date_to: '2026-12-27',
      duration_minutes: 120,
      time_zone: 'Asia/Seoul',
    });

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

  it('shows the confirm action only to the requester', async () => {
    const api = createMockRoomApi();
    const getRequest = api.getRequest.bind(api);
    api.getRequest = async (id) => ({ ...(await getRequest(id)), requester_id: 'u_other' });
    renderAt('/rooms/r_club', api);
    await screen.findByRole('textbox', { name: '메시지 입력' });
    await api.createRequest('r_club', {
      title: '점심 모임',
      date_from: '2026-12-21',
      date_to: '2026-12-27',
      duration_minutes: 60,
      time_zone: 'Asia/Seoul',
    });
    const card = await screen.findByRole('region', { name: /점심 모임/ });
    expect(within(card).getAllByRole('button', { name: '투표' }).length).toBeGreaterThan(0);
    expect(within(card).queryByRole('button', { name: '확정' })).not.toBeInTheDocument();
  });

  it('rejects an empty title without creating a request', async () => {
    const api = createMockRoomApi();
    const spy = vi.spyOn(api, 'createRequest');
    render(
      <RoomApiProvider api={api}>
        <RequestForm roomId="r_club" onDone={vi.fn()} />
      </RoomApiProvider>,
    );
    fireEvent.submit(screen.getByRole('form', { name: '약속 잡기' }));
    expect(
      await within(screen.getByRole('form', { name: '약속 잡기' })).findByRole('alert'),
    ).toHaveTextContent('제목과 날짜를 확인해 주세요.');
    expect(spy).not.toHaveBeenCalled();
  });
});
