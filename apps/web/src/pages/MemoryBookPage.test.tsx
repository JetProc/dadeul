import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, apiFetch } from '../api/http';
import { AiGateContext, writableAiGate } from '../features/gate/context';
import { MemoryCategoryPage } from './MemoryBookPage';

vi.mock('../api/auth', () => ({ useMe: () => ({ data: { id: 'owner' } }) }));
vi.mock('../api/http', async (original) => ({
  ...(await original<typeof import('../api/http')>()),
  apiFetch: vi.fn(),
}));

afterEach(() => vi.mocked(apiFetch).mockReset());

function open(category: string) {
  vi.mocked(apiFetch).mockImplementation(async (path) => {
    // As a server with sharing switched off answers (040 US11.7).
    if (path === '/memory/sharing') throw new ApiError(404, 'Not Found');
    return {
      category: { name: '합성 분류', label: '조금 알아요' },
      items: [
        {
          id: 'memory-1',
          content: '합성 기억',
          source_label: '내가 적음',
          visibility_label: '나만',
          version: 1,
        },
      ],
    };
  });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[`/settings/agents/memory/${category}`]}>
        <Routes>
          <Route path="/settings/agents/memory/:category" element={<MemoryCategoryPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('memory category page', () => {
  it('only lets the owner view and delete saved health memories (040 US2.7)', async () => {
    open('health');
    expect(await screen.findByText('합성 기억')).toBeVisible();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /수정|저장/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '지우기' }));
    fireEvent.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: '지우기' }),
    );
    await waitFor(() =>
      expect(apiFetch).toHaveBeenCalledWith('/memory/items/memory-1', { method: 'DELETE' }),
    );
  });

  it('asks before deleting a memory and deletes nothing on cancel (040 US2.3)', async () => {
    open('food');
    expect(await screen.findByText('합성 기억')).toBeVisible();
    const deletes = () =>
      vi.mocked(apiFetch).mock.calls.filter(([, init]) => init?.method === 'DELETE');
    fireEvent.click(screen.getByRole('button', { name: '지우기' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog).toHaveTextContent('이 기억을 지울까요?');
    expect(dialog).toHaveTextContent('합성 기억');
    expect(deletes()).toHaveLength(0);
    fireEvent.click(within(dialog).getByRole('button', { name: '취소' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    expect(deletes()).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: '지우기' }));
    fireEvent.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: '지우기' }),
    );
    await waitFor(() => expect(deletes()).toHaveLength(1));
    expect(deletes()[0]?.[0]).toBe('/memory/items/memory-1');
  });

  it('keeps writing and editing in other categories', async () => {
    open('food');
    expect(await screen.findByRole('textbox', { name: '기억해 둘 내용' })).toBeVisible();
    expect(screen.getByRole('button', { name: '수정' })).toBeVisible();
  });
});

describe('sharing a memory to one room (040 US11)', () => {
  const allowed = {
    schedule: false,
    food: true,
    favorites: true,
    dates: false,
    errands: false,
    contact: false,
  };
  const rooms = [
    { room_id: 'r1', name: '가족 모임', allowed },
    { room_id: 'r2', name: '산책 모임', allowed: { ...allowed, favorites: false } },
  ];

  function setup({
    category = 'favorites',
    on = true,
    readOnly = false,
    room = null as string | null,
    refuse = undefined as number | undefined,
    aiAllowed = true,
    sharingStatus = (): number => 200,
  } = {}) {
    const patches: unknown[] = [];
    let item = {
      id: 'm1',
      content: '합성 기억',
      source_label: '내가 적음',
      visibility: room ? 'room' : 'owner_only',
      visibility_label: room ? '이 방 사람들' : '나만',
      visibility_room_id: room,
      version: 3,
    };
    vi.mocked(apiFetch).mockImplementation(async (path, init) => {
      if (path === '/memory/sharing') {
        const status = on ? sharingStatus() : 404;
        if (status === 200) return { rooms };
        throw new ApiError(status, 'refused');
      }
      if (path.endsWith('/ai-access')) return { room_id: 'r1', allowed: aiAllowed };
      if (init?.method === 'PATCH') {
        patches.push(init.body);
        if (refuse) throw new ApiError(refuse, 'refused');
        const { visibility } = init.body as { visibility?: { kind: string; room_id?: string } };
        item = { ...item, version: item.version + 1 };
        if (visibility)
          item = {
            ...item,
            visibility: visibility.kind,
            visibility_label: visibility.room_id ? '이 방 사람들' : '나만',
            visibility_room_id: visibility.room_id ?? null,
          };
        return { item };
      }
      return { category: { name: '합성 분류', label: '조금 알아요' }, items: [item] };
    });
    render(
      <QueryClientProvider client={new QueryClient()}>
        <AiGateContext.Provider value={{ ...writableAiGate, readOnly }}>
          <MemoryRouter initialEntries={[`/settings/agents/memory/${category}`]}>
            <Routes>
              <Route path="/settings/agents/memory/:category" element={<MemoryCategoryPage />} />
            </Routes>
          </MemoryRouter>
        </AiGateContext.Provider>
      </QueryClientProvider>,
    );
    return patches;
  }
  const share = () => screen.findByRole('button', { name: '방에 공유' });
  async function pickRoom(name: string) {
    fireEvent.click(await share());
    const sheet = await screen.findByRole('dialog', { name: '어느 방에 공유할까요?' });
    expect(within(sheet).getByText('내 AI가 이 방에서 읽고 말할 수 있어요.')).toBeVisible();
    expect(within(sheet).getByRole('button', { name: '이 방에 공유' })).toBeDisabled();
    fireEvent.click(within(sheet).getByRole('radio', { name }));
    return sheet;
  }

  it('US11.1 shares to the chosen room, names it, and hides it again', async () => {
    const patches = setup();
    const sheet = await pickRoom('가족 모임');
    fireEvent.click(within(sheet).getByRole('button', { name: '이 방에 공유' }));
    expect(await screen.findByText('이 방 사람들: 가족 모임')).toBeVisible();
    expect(screen.getByRole('listitem')).not.toHaveTextContent('내가 적음, ');
    expect(screen.queryByRole('link', { name: '이 방의 공개 설정 열기' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '나만 보기로 바꾸기' }));
    expect(await share()).toBeVisible();
    expect(patches).toEqual([
      { version: 3, visibility: { kind: 'room', room_id: 'r1' } },
      { version: 4, visibility: { kind: 'owner_only' } },
    ]);
  });

  it('US11.1 can still save an open edit after sharing', async () => {
    const patches = setup();
    fireEvent.click(await screen.findByRole('button', { name: '수정' }));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '고친 기억' } });
    const sheet = await pickRoom('가족 모임');
    fireEvent.click(within(sheet).getByRole('button', { name: '이 방에 공유' }));
    await screen.findByText('이 방 사람들: 가족 모임');
    fireEvent.click(screen.getByRole('button', { name: '수정 저장' }));
    await waitFor(() => expect(patches[1]).toEqual({ content: '고친 기억', version: 4 }));
  });

  it('US11.2 says why the AI cannot read it yet, before and after sharing', async () => {
    setup();
    const reason =
      '아직 내 AI가 읽지 못해요. 이 방의 공개 설정 ‘좋아하는 것’에서 ‘내 AI가 읽기’를 골라 주세요.';
    const sheet = await pickRoom('산책 모임');
    expect(within(sheet).getByText(reason)).toBeVisible();
    fireEvent.click(within(sheet).getByRole('button', { name: '이 방에 공유' }));
    expect(await screen.findByText('이 방 사람들: 산책 모임')).toBeVisible();
    expect(screen.getByText(reason)).toBeVisible();
    expect(screen.getByRole('link', { name: '이 방의 공개 설정 열기' })).toHaveAttribute(
      'href',
      '/rooms/r2/privacy',
    );
  });

  it('says that this room must allow my AI, before and after sharing', async () => {
    setup({ aiAllowed: false });
    const text = '이 방에서 내 AI를 허용하면 읽을 수 있어요.';
    const sheet = await pickRoom('가족 모임');
    expect(await within(sheet).findByText(text)).toBeVisible();
    fireEvent.click(within(sheet).getByRole('button', { name: '이 방에 공유' }));
    expect(await screen.findByText('이 방 사람들: 가족 모임')).toBeVisible();
    expect(screen.getByText(text)).toBeVisible();
    expect(screen.getByRole('link', { name: '이 방의 공개 설정 열기' })).toBeVisible();
  });

  it('can still hide a shared memory when the rooms fail to load', async () => {
    const patches = setup({ room: 'r1', sharingStatus: () => 500 });
    expect(await screen.findByText('공유한 방을 불러오지 못했어요.')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: '나만 보기로 바꾸기' }));
    await waitFor(() => expect(screen.queryByText('공유한 방을 불러오지 못했어요.')).toBeNull());
    expect(patches).toEqual([{ version: 3, visibility: { kind: 'owner_only' } }]);
  });

  it('loads the rooms again after a failure', async () => {
    let status = 500;
    setup({ room: 'r1', sharingStatus: () => status });
    await screen.findByText('공유한 방을 불러오지 못했어요.');
    status = 200;
    fireEvent.click(screen.getByRole('button', { name: '다시 시도' }));
    expect(await screen.findByText('이 방 사람들: 가족 모임')).toBeVisible();
    expect(screen.queryByText('공유한 방을 불러오지 못했어요.')).toBeNull();
  });

  it.each(['places', 'health'])('US11.3 has no share action for %s', async (category) => {
    setup({ category });
    expect(await screen.findByText('합성 기억')).toBeVisible();
    await waitFor(() => expect(apiFetch).toHaveBeenCalledWith('/memory/sharing'));
    expect(screen.queryByRole('button', { name: '방에 공유' })).toBeNull();
  });

  it('US11.7 stays as it was while the server has sharing switched off', async () => {
    setup({ on: false });
    expect(await screen.findByText('합성 기억')).toBeVisible();
    await waitFor(() => expect(apiFetch).toHaveBeenCalledWith('/memory/sharing'));
    expect(screen.getByRole('listitem')).toHaveTextContent('내가 적음, 나만');
    expect(screen.queryByText(/공유/)).toBeNull();
  });

  it('US11.8 blocks sharing with a reason while read-only', async () => {
    setup({ readOnly: true });
    expect(await share()).toBeDisabled();
    expect(screen.getByText(/AI 연결이 끊겨 지금은 공유할 수 없어요/)).toBeVisible();
  });

  it('US11.8 still lets the owner hide a memory while read-only', async () => {
    const patches = setup({ readOnly: true, room: 'r1' });
    fireEvent.click(await screen.findByRole('button', { name: '나만 보기로 바꾸기' }));
    expect(await share()).toBeDisabled();
    expect(patches).toEqual([{ version: 3, visibility: { kind: 'owner_only' } }]);
  });

  it.each([
    [409, '그사이 기억이 바뀌었어요. 다시 확인해 주세요.'],
    [500, '공유하지 못했어요. 다시 시도해 주세요.'],
  ])('reports a refused share (%i) and keeps the memory private', async (refuse, text) => {
    setup({ refuse });
    const sheet = await pickRoom('가족 모임');
    fireEvent.click(within(sheet).getByRole('button', { name: '이 방에 공유' }));
    expect(await screen.findByText(text)).toBeVisible();
    expect(screen.queryByText(/이 방 사람들/)).toBeNull();
  });
});
