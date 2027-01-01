import { JOIN_MESSAGES } from '@dadeul/room-protocol';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { vi } from 'vitest';
import { mockApi } from '../../test/fetch-mock';
import { renderAt } from '../../test/render';

const me = { id: 'u1', displayName: '민지', email: null };
const view = {
  room_name: '가족 모임',
  max_chars: 500,
  guide: JOIN_MESSAGES.reply_guide,
  expires_at: new Date(Date.now() + 60_000).toISOString(),
};

function setup(extra: Record<string, (body: unknown) => { status: number; body?: unknown }> = {}) {
  return mockApi({
    'GET /auth/me': () => ({ status: 200, body: me }),
    'GET /r/ref-1': () => ({ status: 200, body: view }),
    ...extra,
  });
}

describe('ReplyConfirm (spec 035 US4.5–US4.7)', () => {
  beforeEach(() => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === '(display-mode: standalone)',
    }));
  });

  it.each([
    [404, undefined, JOIN_MESSAGES.read_only_ended],
    [410, undefined, JOIN_MESSAGES.read_only_ended],
    [409, 'reply_used', JOIN_MESSAGES.reply_used],
    [503, undefined, JOIN_MESSAGES.ai_blocked],
  ] as const)('can leave a %i reply without browser history', async (status, error, message) => {
    setup({ 'GET /r/ref-1': () => ({ status, body: { error } }) });
    const router = renderAt('/r/ref-1');
    expect(await screen.findByText(message)).toBeVisible();
    fireEvent.click(screen.getByRole('link', { name: '처음 화면으로' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
  });

  it('can go home after cancelling a draft without sending it', async () => {
    const fetch = setup();
    const router = renderAt('/r/ref-1');
    fireEvent.change(await screen.findByRole('textbox'), { target: { value: '초안' } });
    fireEvent.click(screen.getByRole('button', { name: JOIN_MESSAGES.cancel }));
    expect(screen.getByRole('textbox')).toHaveValue('');
    fireEvent.click(screen.getByRole('link', { name: '처음 화면으로' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
    expect(fetch.mock.calls.some(([url]) => /\/(prepare|confirm)$/.test(String(url)))).toBe(false);
  });

  it('opens without posting, pastes the draft, previews the server copy, and sends once', async () => {
    const confirms: unknown[] = [];
    const fetch = setup({
      'POST /r/ref-1/prepare': (body) => ({
        status: 200,
        body: {
          preview: (body as { draft: string }).draft,
          display_hash: 'hash-1',
          confirm_nonce: 'nonce-1',
          expires_at: new Date(Date.now() + 120_000).toISOString(),
        },
      }),
      'POST /r/ref-1/confirm': (body) => {
        confirms.push(body);
        return { status: 200, body: { status: 'posted', message_id: 'm1' } };
      },
    });
    const router = renderAt('/r/ref-1');
    expect(await screen.findByText('가족 모임')).toBeVisible();
    expect(screen.getByText(JOIN_MESSAGES.reply_guide)).toBeVisible();
    expect(fetch.mock.calls.some(([url]) => String(url).includes('/confirm'))).toBe(false);
    const textbox = screen.getByRole('textbox');
    fireEvent.change(textbox, { target: { value: '토요일 저녁 어때요?' } });
    fireEvent.click(screen.getByRole('button', { name: JOIN_MESSAGES.send }));
    expect(await screen.findByText(JOIN_MESSAGES.reply_confirm)).toBeVisible();
    expect(screen.getAllByText('토요일 저녁 어때요?').length).toBeGreaterThan(1);
    fireEvent.click(screen.getByRole('button', { name: JOIN_MESSAGES.send }));
    await waitFor(() =>
      expect(confirms).toEqual([
        {
          draft: '토요일 저녁 어때요?',
          display_hash: 'hash-1',
          confirm_nonce: 'nonce-1',
        },
      ]),
    );
    expect(await screen.findByText('답장을 보냈어요.')).toBeVisible();
    fireEvent.click(screen.getByRole('link', { name: '처음 화면으로' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
  });

  it('shows the owner-only fixed sentence without room name for another account', async () => {
    setup({
      'GET /r/ref-1': () => ({
        status: 403,
        body: { error: 'reply_owner_only', message: JOIN_MESSAGES.reply_owner_only },
      }),
    });
    renderAt('/r/ref-1');
    expect(await screen.findByText(JOIN_MESSAGES.reply_owner_only)).toBeVisible();
    expect(screen.getByRole('link', { name: '처음 화면으로' })).toHaveAttribute('href', '/');
    expect(screen.queryByText('가족 모임')).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('shows reply_used on a retried or second-tab confirmation', async () => {
    setup({
      'POST /r/ref-1/prepare': (body) => ({
        status: 200,
        body: {
          preview: (body as { draft: string }).draft,
          display_hash: 'hash-1',
          confirm_nonce: 'nonce-1',
          expires_at: new Date(Date.now() + 120_000).toISOString(),
        },
      }),
      'POST /r/ref-1/confirm': () => ({
        status: 409,
        body: { error: 'reply_used', message: JOIN_MESSAGES.reply_used },
      }),
    });
    renderAt('/r/ref-1');
    fireEvent.change(await screen.findByRole('textbox'), { target: { value: '초안' } });
    fireEvent.click(screen.getByRole('button', { name: JOIN_MESSAGES.send }));
    await screen.findByText(JOIN_MESSAGES.reply_confirm);
    fireEvent.click(screen.getByRole('button', { name: JOIN_MESSAGES.send }));
    expect(await screen.findByText(JOIN_MESSAGES.reply_used)).toBeVisible();
  });

  it('links a held reply to the review screen (spec 052 US4.4)', async () => {
    setup({
      'POST /r/ref-1/prepare': (body) => ({
        status: 200,
        body: {
          preview: (body as { draft: string }).draft,
          display_hash: 'hash-1',
          confirm_nonce: 'nonce-1',
          expires_at: new Date(Date.now() + 120_000).toISOString(),
        },
      }),
      'POST /r/ref-1/confirm': () => ({ status: 200, body: { status: 'held' } }),
    });
    renderAt('/r/ref-1');
    fireEvent.change(await screen.findByRole('textbox'), { target: { value: '제가 챙길게요' } });
    fireEvent.click(screen.getByRole('button', { name: JOIN_MESSAGES.send }));
    await screen.findByText(JOIN_MESSAGES.reply_confirm);
    expect(screen.queryByRole('link', { name: '보류된 메시지 확인하기' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: JOIN_MESSAGES.send }));
    expect(await screen.findByRole('link', { name: '보류된 메시지 확인하기' })).toHaveAttribute(
      'href',
      '/settings/agents/review#pending',
    );
  });
});
