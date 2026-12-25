import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiFetch } from '../api/http';
import { MemoryCategoryPage } from './MemoryBookPage';

vi.mock('../api/auth', () => ({ useMe: () => ({ data: { id: 'owner' } }) }));
vi.mock('../api/http', () => ({ apiFetch: vi.fn() }));

afterEach(() => vi.mocked(apiFetch).mockReset());

function open(category: string) {
  vi.mocked(apiFetch).mockImplementation(async () => ({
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
  }));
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
