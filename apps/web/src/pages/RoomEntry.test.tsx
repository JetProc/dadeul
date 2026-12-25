import { fireEvent, screen, waitFor } from '@testing-library/react';
import { createMockRoomApi } from '../api';
import { MOCK_JOINABLE_CODE } from '../api/mock-api';
import { renderAt } from '../test/render-chat';

// Spec 020: create a room, see its invite code, join by code.
describe('room create and join (spec 020)', () => {
  it.each([
    ['방 만들기', '채팅방 만들기', '방 이름', '만들기'],
    ['초대 코드로 참여', '채팅방 참여하기', '초대 코드', '참여하기'],
  ])('opens %s in a dismissible dialog', async (trigger, title, label, submit) => {
    renderAt('/');
    fireEvent.click(await screen.findByRole('button', { name: trigger }));
    const dialog = screen.getByRole('dialog', { name: title });
    const input = screen.getByLabelText(label);
    expect(dialog).toContainElement(input);
    expect(input).toHaveFocus();
    fireEvent.change(input, { target: { value: '   ' } });
    expect(screen.getByRole('button', { name: submit })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: '닫기' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('US1.1 creates a room once and opens it; it shows up in the list', async () => {
    const api = createMockRoomApi();
    const create = vi.spyOn(api, 'createRoom');
    const { router } = renderAt('/', api);
    fireEvent.click(await screen.findByRole('button', { name: '방 만들기' }));
    fireEvent.change(screen.getByLabelText('방 이름'), { target: { value: '  주말 모임 ' } });
    fireEvent.click(screen.getByRole('button', { name: '만들기' }));
    await waitFor(() => expect(router.state.location.pathname).toMatch(/^\/rooms\/r_new/));
    expect(create).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledWith('주말 모임');
    expect(await api.listRooms()).toEqual(
      expect.arrayContaining([expect.objectContaining({ name: '주말 모임' })]),
    );
  });

  it('US1.2 rejects an empty or too long name without a request', async () => {
    const api = createMockRoomApi();
    const create = vi.spyOn(api, 'createRoom');
    renderAt('/', api);
    fireEvent.click(await screen.findByRole('button', { name: '방 만들기' }));
    expect(screen.getByRole('button', { name: '만들기' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('방 이름'), { target: { value: 'x'.repeat(200) } });
    fireEvent.click(screen.getByRole('button', { name: '만들기' }));
    expect(screen.getByRole('alert')).toHaveTextContent('방 이름은');
    expect(create).not.toHaveBeenCalled();
  });

  it('US1.3 keeps the name and offers a retry when the server fails', async () => {
    const api = createMockRoomApi();
    api.createRoom = async () => {
      throw new Error('boom');
    };
    renderAt('/', api);
    fireEvent.click(await screen.findByRole('button', { name: '방 만들기' }));
    fireEvent.change(screen.getByLabelText('방 이름'), { target: { value: '주말 모임' } });
    fireEvent.click(screen.getByRole('button', { name: '만들기' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('잠시 후 다시 시도');
    expect(screen.getByLabelText('방 이름')).toHaveValue('주말 모임');
  });

  it('US2.1 shows the invite code to a member and copies it', async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const { router } = renderAt('/rooms/r_classmates');
    fireEvent.pointerDown(await screen.findByRole('button', { name: '채팅방 메뉴' }), {
      button: 0,
      ctrlKey: false,
    });
    fireEvent.click(await screen.findByRole('menuitem', { name: '초대하기' }));
    expect(await screen.findByText('code-r_classmates')).toBeInTheDocument();
    // N3: the copy names the button the friend actually sees.
    expect(
      screen.getByText(
        '코드를 받은 친구가 채팅 목록의 "초대 코드로 참여"에 넣으면 이 방에 들어와요.',
      ),
    ).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: '초대 코드 복사' }));
    expect(writeText).toHaveBeenCalledWith('code-r_classmates');
    expect(await screen.findByText('초대 코드를 복사했어요.')).toBeInTheDocument();
    // US2.2: the code is not in the address or browser storage.
    expect(router.state.location.pathname + router.state.location.search).not.toContain('code-');
    expect(JSON.stringify({ ...localStorage })).not.toContain('code-');
    expect(JSON.stringify({ ...sessionStorage })).not.toContain('code-');
  });

  it('US3.1 joins with a code and opens the room; joining again is the same room', async () => {
    const api = createMockRoomApi();
    const { router } = renderAt('/', api);
    fireEvent.click(await screen.findByRole('button', { name: '초대 코드로 참여' }));
    fireEvent.change(screen.getByLabelText('초대 코드'), { target: { value: MOCK_JOINABLE_CODE } });
    fireEvent.click(screen.getByRole('button', { name: '참여하기' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/rooms/r_friends'));
    expect((await api.joinRoom(MOCK_JOINABLE_CODE)).id).toBe('r_friends');
    expect((await api.listRooms()).filter((r) => r.id === 'r_friends')).toHaveLength(1);
  });

  it('US3.2 says an unknown code was not found without repeating it', async () => {
    const { router } = renderAt('/');
    fireEvent.click(await screen.findByRole('button', { name: '초대 코드로 참여' }));
    fireEvent.change(screen.getByLabelText('초대 코드'), { target: { value: 'NOPE-123' } });
    fireEvent.click(screen.getByRole('button', { name: '참여하기' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('초대 코드를 찾을 수 없어요.');
    expect(alert).not.toHaveTextContent('NOPE-123');
    expect(router.state.location.pathname).toBe('/');
  });
});
