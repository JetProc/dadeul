import type { ApprovalView } from '@dadeul/room-protocol';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { createMockRoomApi, RoomApiProvider } from '../api';
import type { RoomApi } from '../api/room-api';
import { RequestCard } from './RequestCard';

const input = {
  title: '송년회',
  date_from: '2026-12-20',
  date_to: '2026-12-21',
  duration_minutes: 60,
  time_zone: 'Asia/Seoul',
};

async function setup(override: (api: RoomApi) => Partial<RoomApi> = () => ({}), confirm = false) {
  const base = createMockRoomApi();
  const api = { ...base, ...override(base) } as RoomApi;
  const created = await api.createRequest('r_classmates', input);
  const first = created.candidates[0];
  if (confirm && first) await base.confirmRequest(created.id, first.id);
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <RoomApiProvider api={api}>
        <RequestCard requestId={created.id} roomId="r_classmates" members={[]} />
      </RoomApiProvider>
    </QueryClientProvider>,
  );
  return { api };
}

describe('RequestCard', () => {
  it('lets the requester cancel an open request', async () => {
    await setup();
    fireEvent.click(await screen.findByRole('button', { name: '요청 취소' }));
    expect(await screen.findByText('취소됨')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '요청 취소' })).not.toBeInTheDocument();
  });

  it('shows cancel from can_cancel even for an open request that cannot be confirmed', async () => {
    await setup((base) => ({
      getRequest: async (id) => ({
        ...(await base.getRequest(id)),
        status: 'open',
        candidates: [],
        can_confirm: false,
        can_cancel: true,
      }),
    }));
    expect(await screen.findByRole('button', { name: '요청 취소' })).toBeInTheDocument();
  });

  it('hides cancel when can_cancel is false', async () => {
    await setup((base) => ({
      getRequest: async (id) => ({ ...(await base.getRequest(id)), can_cancel: false }),
    }));
    await screen.findByText('송년회');
    expect(screen.queryByRole('button', { name: '요청 취소' })).not.toBeInTheDocument();
  });

  it('offers 다시 요청 next to an expired approval and shows the new pending one', async () => {
    let expired = true;
    await setup(
      (base) => ({
        getRequest: async (id) => ({
          ...(await base.getRequest(id)),
          can_rerequest_approval: expired,
        }),
        listApprovals: async () =>
          (await base.listApprovals()).map(
            (a, i): ApprovalView => (expired && i === 0 ? { ...a, status: 'expired' } : a),
          ),
        rerequestApproval: async (id) => {
          expired = false;
          return base.rerequestApproval(id);
        },
      }),
      true,
    );
    await screen.findByText('승인 요청이 만료됐어요');
    fireEvent.click(screen.getByRole('button', { name: '다시 요청' }));
    expect(await screen.findByRole('button', { name: '승인' })).toBeInTheDocument();
  });

  it('sends one re-request on a double click and shows no error', async () => {
    let calls = 0;
    let release: () => void = () => {};
    await setup(
      (base) => ({
        getRequest: async (id) => ({
          ...(await base.getRequest(id)),
          can_rerequest_approval: calls === 0,
        }),
        listApprovals: async () =>
          (await base.listApprovals()).map(
            (a, i): ApprovalView => (calls === 0 && i === 0 ? { ...a, status: 'expired' } : a),
          ),
        rerequestApproval: async (id) => {
          calls += 1;
          await new Promise<void>((r) => {
            release = r;
          });
          return base.rerequestApproval(id);
        },
      }),
      true,
    );
    await screen.findByText('승인 요청이 만료됐어요');
    const button = screen.getByRole('button', { name: '다시 요청' });
    fireEvent.click(button);
    expect(button).toBeDisabled();
    fireEvent.click(button);
    release();
    expect(await screen.findByRole('button', { name: '승인' })).toBeInTheDocument();
    expect(calls).toBe(1);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('hides 다시 요청 when the server does not allow it', async () => {
    await setup(
      (base) => ({
        listApprovals: async () =>
          (await base.listApprovals()).map((a): ApprovalView => ({ ...a, status: 'expired' })),
      }),
      true,
    );
    await screen.findByText('승인 요청이 만료됐어요');
    expect(screen.queryByRole('button', { name: '다시 요청' })).not.toBeInTheDocument();
  });

  it('says the approval expired only when it did', async () => {
    let expired = false;
    await setup(
      (base) => ({
        decideApproval: async () => {
          throw new Error('409');
        },
        listApprovals: async () =>
          (await base.listApprovals()).map(
            (a): ApprovalView => (expired ? { ...a, status: 'expired' } : a),
          ),
      }),
      true,
    );
    fireEvent.click(await screen.findByRole('button', { name: '승인' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('잠시 후 다시 시도해 주세요');
    expired = true;
    fireEvent.click(screen.getByRole('button', { name: '거절' }));
    expect(await screen.findByText('승인 요청이 만료됐어요.')).toBeInTheDocument();
  });

  it('refreshes re-request permission when an approval expires before the decision', async () => {
    let expired = false;
    await setup(
      (base) => ({
        getRequest: async (id) => ({
          ...(await base.getRequest(id)),
          can_rerequest_approval: expired,
        }),
        decideApproval: async () => {
          expired = true;
          throw new Error('409');
        },
        listApprovals: async () =>
          (await base.listApprovals()).map(
            (a): ApprovalView => (expired ? { ...a, status: 'expired' } : a),
          ),
      }),
      true,
    );
    fireEvent.click(await screen.findByRole('button', { name: '승인' }));
    expect(await screen.findByRole('button', { name: '다시 요청' })).toBeEnabled();
  });
});

describe('RequestCard AI proxy vote (spec 024)', () => {
  const agentVoted = (base: RoomApi) => ({
    getRequest: async (id: string) => {
      const r = await base.getRequest(id);
      const first = r.candidates[0];
      if (!first) throw new Error('no candidate');
      first.voters = ['u_me'];
      first.votes = [{ user_id: 'u_me', by: 'agent' as const, provider_name: 'Claude' }];
      return { ...r, my_vote: first.id, my_vote_by: 'agent' as const };
    },
    listVoteNotices: async () => [],
  });

  it('US1.2, US1.3 marks the AI vote and lets the owner cancel it', async () => {
    const cleared: string[] = [];
    const { api } = await setup((base) => ({
      ...agentVoted(base),
      clearVote: async (id: string) => {
        cleared.push(id);
        return base.clearVote(id);
      },
    }));
    expect(
      await screen.findByRole('img', { name: /나간 구성원의 AI\(Claude\)가 대신 투표/ }),
    ).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('대신 투표했어요');
    fireEvent.click(screen.getByRole('button', { name: 'AI 투표 취소' }));
    await screen.findByText('송년회');
    expect(cleared).toHaveLength(1);
    expect(api).toBeDefined();
  });

  it('US3.1 lets the owner vote directly over the AI vote', async () => {
    await setup(agentVoted);
    expect(await screen.findByRole('button', { name: '직접 투표' })).toBeEnabled();
  });
});

describe('RequestCard vote and confirmation messages', () => {
  it('US2.2 shows the confirmed time once when the vote card and confirmation card are both in the log', async () => {
    const api = createMockRoomApi();
    const created = await api.createRequest('r_classmates', input);
    const first = created.candidates[0];
    if (!first) throw new Error('no candidate');
    await api.confirmRequest(created.id, first.id);
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <RoomApiProvider api={api}>
          <RequestCard requestId={created.id} roomId="r_classmates" members={[]} card="vote" />
          <RequestCard
            requestId={created.id}
            roomId="r_classmates"
            members={[]}
            card="confirmation"
          />
        </RoomApiProvider>
      </QueryClientProvider>,
    );
    expect(await screen.findByText('내 캘린더에 추가할까요?')).toBeInTheDocument();
    expect(screen.getAllByText('내 캘린더에 추가할까요?')).toHaveLength(1);
    const cards = screen.getAllByRole('region');
    expect(cards).toHaveLength(2);
    for (const card of cards) {
      const labelId = card.getAttribute('aria-labelledby');
      const heading = document.getElementById(labelId ?? '');
      expect(heading).toBeInTheDocument();
      expect(card).toContainElement(heading);
    }
    expect(screen.queryByRole('button', { name: '투표' })).not.toBeInTheDocument();
  });
});
