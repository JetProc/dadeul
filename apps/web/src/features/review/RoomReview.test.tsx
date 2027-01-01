import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { createMockRoomApi } from '../../api';
import { renderAt } from '../../test/render-chat';
import { approvalOf, heldOf } from '../../test/review-server';

const ROOM = 'r_classmates';
const notice = (name: string) => ({
  kind: 'system' as const,
  id: `s_${name}`,
  text: `${name}에게 직접 확인이 필요해요`,
  sentAt: '2026-12-20T03:00:00.000Z',
});

async function open(over: {
  held?: ReturnType<typeof heldOf>[];
  approvals?: ReturnType<typeof approvalOf>[];
  fail?: boolean;
}) {
  const api = createMockRoomApi();
  const me = await api.getCurrentUser();
  const state = { held: over.held ?? [], approvals: over.approvals ?? [] };
  let reads = 0;
  api.listHeld = async () => {
    reads++;
    if (over.fail) throw new Error('down');
    return state.held;
  };
  api.listApprovals = async () => {
    if (over.fail) throw new Error('down');
    return state.approvals;
  };
  const page = await api.listMessages(ROOM);
  api.listMessages = async () => ({
    ...page,
    messages: [...page.messages, notice(me.name), notice('다른사람')],
  });
  const view = renderAt(`/rooms/${ROOM}`, api);
  await screen.findByText(`${me.name}에게 직접 확인이 필요해요`);
  return { ...view, state, reads: () => reads };
}

describe('review entry points in a room (spec 052 US4)', () => {
  it('US4.2 shows the owner how many items wait and opens the review screen', async () => {
    const { router } = await open({
      held: [heldOf({ room_id: ROOM })],
      approvals: [
        approvalOf({ room_id: ROOM }),
        approvalOf({ id: 'a2', room_id: 'other' }),
        approvalOf({ id: 'a3', room_id: ROOM, kind: 'calendar.add', request_id: 'q1' }),
      ],
    });
    expect(await screen.findByText(/내 확인을 기다리는 것이 2개 있어요/)).toBeVisible();
    fireEvent.click(screen.getByRole('link', { name: '확인하기' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/settings/agents/review'));
    expect(router.state.location.hash).toBe('#pending');
    expect(router.state.location.state).toEqual({ from: `/rooms/${ROOM}` });
  });

  it.each([
    ['nothing waits', {}],
    ['the read fails', { fail: true }],
  ])('US4.2 shows no bar and keeps the conversation when %s', async (_, over) => {
    const { reads } = await open(over);
    await waitFor(() => expect(reads()).toBeGreaterThan(0));
    expect(screen.getByRole('log')).toBeVisible();
    expect(screen.queryByText(/내 확인을 기다리는 것/)).toBeNull();
    expect(screen.queryByRole('link', { name: '요청 확인하기' })).toBeNull();
  });

  it('US4.2 reads again when a new message arrives', async () => {
    const { api, state } = await open({});
    expect(screen.queryByText(/내 확인을 기다리는 것/)).toBeNull();
    state.held = [heldOf({ room_id: ROOM })];
    await act(async () => {
      await api.sendMessage({ roomId: ROOM, text: '새 글' });
    });
    expect(await screen.findByText(/내 확인을 기다리는 것이 1개 있어요/)).toBeVisible();
  });

  it('US4.3 links only the notice that asks me, while my approval waits', async () => {
    await open({ approvals: [approvalOf({ room_id: ROOM })] });
    const link = await screen.findByRole('link', { name: '요청 확인하기' });
    expect(link).toHaveAttribute('href', '/settings/agents/review#pending');
    const log = screen.getByRole('log');
    expect(within(log).getAllByRole('link', { name: '요청 확인하기' })).toHaveLength(1);
    expect(link.parentElement).not.toHaveTextContent('다른사람');
  });
});
