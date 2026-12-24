import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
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
    await waitFor(() =>
      expect(apiFetch).toHaveBeenCalledWith('/memory/items/memory-1', { method: 'DELETE' }),
    );
  });

  it('keeps writing and editing in other categories', async () => {
    open('food');
    expect(await screen.findByRole('textbox', { name: '기억해 둘 내용' })).toBeVisible();
    expect(screen.getByRole('button', { name: '수정' })).toBeVisible();
  });
});
