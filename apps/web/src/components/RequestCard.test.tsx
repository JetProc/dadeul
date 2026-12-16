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
});
