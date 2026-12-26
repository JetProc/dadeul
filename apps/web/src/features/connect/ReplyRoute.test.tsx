import { JOIN_MESSAGES } from '@dadeul/room-protocol';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { vi } from 'vitest';
import { mockApi } from '../../test/fetch-mock';
import { renderAt } from '../../test/render';

const view = {
  room_name: '가족 모임',
  max_chars: 500,
  guide: JOIN_MESSAGES.reply_guide,
  expires_at: new Date(Date.now() + 60_000).toISOString(),
};

describe('ReplyRoute login return (spec 035 FR-034)', () => {
  it('keeps a standalone exit when the login check fails', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    mockApi({ 'GET /auth/me': () => ({ status: 503 }) });
    const router = renderAt('/r/ref-1');
    expect(await screen.findByText('로그인 상태를 확인하지 못했어요')).toBeVisible();
    fireEvent.click(screen.getByRole('link', { name: '처음 화면으로' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
  });

  it('signed-out reply link stores the reference server-side and redirects with only /r as next', async () => {
    const intents: unknown[] = [];
    const fetch = mockApi({
      'GET /auth/me': () => ({ status: 401 }),
      'POST /auth/reply-intent': (body) => {
        intents.push(body);
        return { status: 204 };
      },
      'GET /auth/public-options': () => ({
        status: 200,
        body: { providers: ['kakao'], migration: false },
      }),
    });
    const router = renderAt('/r/secret-reply-ref');
    await waitFor(() => expect(intents).toEqual([{ reply_ref: 'secret-reply-ref' }]));
    await waitFor(() => expect(router.state.location.pathname).toBe('/sign-in'));
    expect(router.state.location.search).toBe('?next=%2Fr');
    expect(router.state.location.search).not.toContain('secret-reply-ref');
    expect(decodeURIComponent(router.state.location.search)).not.toContain('secret-reply-ref');
    for (const [url] of fetch.mock.calls) {
      expect(String(url)).not.toContain('secret-reply-ref');
      expect(decodeURIComponent(String(url))).not.toContain('secret-reply-ref');
    }
    expect(await screen.findByRole('button', { name: '카카오 로그인' })).toBeVisible();
    expect(decodeURIComponent(window.location.href)).not.toContain('secret-reply-ref');
  });

  it('after login returns to /r and uses the HttpOnly intent API without a reference in the URL', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    const fetch = mockApi({
      'GET /auth/me': () => ({
        status: 200,
        body: { id: 'u1', displayName: '민지', email: null },
      }),
      'GET /auth/public-options': () => ({
        status: 200,
        body: { providers: ['kakao'], migration: false },
      }),
      'GET /r': () => ({ status: 200, body: view }),
    });
    const router = renderAt('/sign-in?next=%2Fr');
    expect(await screen.findByText('가족 모임')).toBeVisible();
    expect(screen.getByRole('heading', { name: '가족 모임' })).toHaveClass('text-headline');
    expect(screen.getByRole('textbox').closest('section')).toHaveClass('felt-surface');
    expect(screen.getByRole('textbox')).toHaveClass('resize-none', 'text-base');
    expect(screen.getByRole('link', { name: '처음 화면으로' })).toHaveAttribute('href', '/');
    expect(router.state.location.pathname).toBe('/r');
    expect(router.state.location.pathname).not.toContain('secret');
    expect(fetch.mock.calls.some(([url]) => String(url).endsWith('/r'))).toBe(true);
    expect(fetch.mock.calls.some(([url]) => String(url).includes('/r/secret'))).toBe(false);
  });

  it('a signed-in owner opening the official link directly still uses the path reference', async () => {
    mockApi({
      'GET /auth/me': () => ({
        status: 200,
        body: { id: 'u1', displayName: '민지', email: null },
      }),
      'GET /r/ref-1': () => ({ status: 200, body: view }),
    });
    renderAt('/r/ref-1');
    expect(await screen.findByText('가족 모임')).toBeVisible();
    expect(screen.queryByRole('link', { name: '처음 화면으로' })).toBeNull();
  });
});
