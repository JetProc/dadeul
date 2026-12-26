import { fireEvent, screen, waitFor } from '@testing-library/react';
import { vi } from 'vitest';
import { mockApi } from '../test/fetch-mock';
import { renderAt } from '../test/render';

describe('sign-in', () => {
  it('redirects signed-out visitors to sign-in', async () => {
    mockApi({
      'GET /auth/me': () => ({ status: 401 }),
      'GET /auth/public-options': () => ({
        status: 200,
        body: { providers: ['kakao', 'google'], migration: false },
      }),
    });
    const router = renderAt('/');
    expect(await screen.findByRole('button', { name: '카카오 로그인' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/sign-in');
    expect(screen.getByRole('link', { name: '개인정보 처리방침' })).toHaveAttribute(
      'href',
      '/privacy',
    );
    expect(screen.getByRole('link', { name: '이용약관' })).toHaveAttribute('href', '/terms');
  });

  it('shows the chat list for a signed-in visitor', async () => {
    mockApi({
      'GET /auth/me': () => ({ status: 200, body: { id: 'u1', displayName: '민지', email: null } }),
    });
    renderAt('/');
    expect(await screen.findByRole('heading', { name: '채팅' })).toBeInTheDocument();
  });

  it('shows social login only when the migration window is closed', async () => {
    mockApi({
      'GET /auth/me': () => ({ status: 401 }),
      'GET /auth/public-options': () => ({
        status: 200,
        body: { providers: ['kakao', 'google'], migration: false },
      }),
    });
    renderAt('/sign-in');
    expect(await screen.findByRole('button', { name: 'Google로 로그인' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '카카오 로그인' })).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /이미 이메일로 가입/ })).not.toBeInTheDocument();
  });

  it.each([200, 503])('retries unavailable sign-in methods (status %i)', async (status) => {
    let ready = false;
    mockApi({
      'GET /auth/me': () => ({ status: 401 }),
      'GET /auth/public-options': () => ({
        status: ready ? 200 : status,
        body: { providers: ready ? ['google'] : [], migration: false },
      }),
    });
    renderAt('/sign-in');
    expect(await screen.findByRole('alert')).toHaveTextContent('로그인');
    expect(screen.queryByRole('button', { name: /카카오|Google/ })).not.toBeInTheDocument();
    ready = true;
    fireEvent.click(screen.getByRole('button', { name: '다시 시도' }));
    expect(await screen.findByRole('button', { name: 'Google로 로그인' })).toBeVisible();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /카카오/ })).not.toBeInTheDocument();
  });

  it('keeps the available method after a failed login start', async () => {
    mockApi({
      'GET /auth/me': () => ({ status: 401 }),
      'GET /auth/public-options': () => ({
        status: 200,
        body: { providers: ['kakao'], migration: false },
      }),
      'POST /auth/kakao/start': () => ({ status: 503 }),
    });
    renderAt('/sign-in');
    const button = await screen.findByRole('button', { name: '카카오 로그인' });
    fireEvent.click(button);
    expect(await screen.findByRole('alert')).toHaveTextContent('카카오');
    expect(button).toBeEnabled();
  });

  it('offers account linking after the migration code without signing in', async () => {
    const fetch = mockApi({
      'GET /auth/me': () => ({ status: 401 }),
      'GET /auth/public-options': () => ({
        status: 200,
        body: { providers: ['kakao', 'google'], migration: true },
      }),
      'POST /auth/migration/email/start': () => ({ status: 204 }),
      'POST /auth/migration/email/verify': (body) =>
        (body as { code: string }).code === '123456' ? { status: 204 } : { status: 401 },
    });
    const router = renderAt('/sign-in');
    fireEvent.click(await screen.findByRole('link', { name: /이미 이메일로 가입/ }));
    fireEvent.change(await screen.findByLabelText('기존 다들 계정에 사용한 이메일'), {
      target: { value: 'a@example.test' },
    });
    fireEvent.click(screen.getByRole('button', { name: '코드 받기' }));
    const code = await screen.findByLabelText(/6자리 코드/);
    fireEvent.change(code, { target: { value: '000000' } });
    fireEvent.click(screen.getByRole('button', { name: '이메일 확인' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('코드가 맞지 않거나 만료됐어요.');

    fireEvent.change(code, { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: '이메일 확인' }));
    expect(await screen.findByRole('button', { name: '카카오로 연결하기' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/account-migration');
    expect(fetch.mock.calls.some(([url]) => String(url).endsWith('/auth/email/verify'))).toBe(
      false,
    );
  });

  it.each(['/sign-in', '/sign-in?review', '/sign-in?handoff=challenge'])(
    'signed-in visitors at %s see no sign-in or account-link UI',
    async (path) => {
      mockApi({
        'GET /auth/me': () => ({
          status: 200,
          body: { id: 'u1', displayName: '민지', email: null },
        }),
        'GET /auth/public-options': () => ({
          status: 200,
          body: { providers: ['kakao', 'google'], migration: false },
        }),
      });
      const router = renderAt(path);
      expect(await screen.findByRole('heading', { name: '채팅' })).toBeInTheDocument();
      expect(router.state.location.pathname).toBe('/');
      expect(screen.queryByRole('button', { name: /카카오|Google/ })).not.toBeInTheDocument();
      expect(screen.queryByText(/심사 계정/)).not.toBeInTheDocument();
    },
  );

  it('signed-in visitors are redirected away from account migration without social buttons', async () => {
    mockApi({
      'GET /auth/me': () => ({ status: 200, body: { id: 'u1', displayName: '민지', email: null } }),
      'GET /auth/public-options': () => ({
        status: 200,
        body: { providers: ['kakao', 'google'], migration: true },
      }),
    });
    const router = renderAt('/account-migration');
    expect(await screen.findByRole('heading', { name: '채팅' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/');
    expect(screen.queryByRole('button', { name: /카카오|Google/ })).not.toBeInTheDocument();
  });

  it('asks for a display name after the social callback', async () => {
    mockApi({
      'GET /auth/me': () => ({ status: 200, body: { id: 'u1', displayName: null, email: null } }),
      'PATCH /auth/me': () => ({
        status: 200,
        body: { id: 'u1', displayName: '민지', email: null },
      }),
    });
    const router = renderAt('/sign-in?social=signed-in');
    fireEvent.change(await screen.findByLabelText('친구들에게 보일 이름을 정해 주세요'), {
      target: { value: '민지' },
    });
    fireEvent.click(screen.getByRole('button', { name: '시작하기' }));
    expect(await screen.findByRole('heading', { name: '채팅' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/');
  });

  it('keeps the session after a failed sign-out and lets the user retry', async () => {
    let attempts = 0;
    mockApi({
      'GET /auth/me': () => ({ status: 401 }),
      'POST /auth/sign-out': () => ({ status: ++attempts === 1 ? 503 : 204 }),
    });
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    const router = renderAt('/sign-out');
    expect(await screen.findByText('로그아웃하지 못했어요.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '처음 화면으로' })).toHaveAttribute('href', '/');
    expect(router.state.location.pathname).toBe('/sign-out');
    fireEvent.click(screen.getByRole('button', { name: '다시 시도' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/sign-in'));
    expect(attempts).toBe(2);
  });

  it('signs out and returns to sign-in', async () => {
    let signedIn = true;
    mockApi({
      'GET /auth/me': () =>
        signedIn
          ? { status: 200, body: { id: 'u1', displayName: '민지', email: null } }
          : { status: 401 },
      'GET /auth/public-options': () => ({
        status: 200,
        body: { providers: ['kakao'], migration: false },
      }),
      'POST /auth/sign-out': () => {
        signedIn = false;
        return { status: 204 };
      },
    });
    const router = renderAt('/sign-out');
    await waitFor(() => expect(router.state.location.pathname).toBe('/sign-in'));
    expect(await screen.findByRole('button', { name: '카카오 로그인' })).toBeInTheDocument();
  });
});
