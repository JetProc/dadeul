import { fireEvent, screen, waitFor } from '@testing-library/react';
import { mockApi } from '../test/fetch-mock';
import { renderAt } from '../test/render';

describe('sign-in', () => {
  it('redirects signed-out visitors to sign-in', async () => {
    mockApi({ 'GET /auth/me': () => ({ status: 401 }) });
    const router = renderAt('/');
    expect(await screen.findByLabelText('이메일로 로그인하거나 가입해요')).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/sign-in');
  });

  it('shows the chat list for a signed-in visitor', async () => {
    mockApi({
      'GET /auth/me': () => ({ status: 200, body: { id: 'u1', displayName: '민지', email: null } }),
    });
    renderAt('/');
    expect(await screen.findByRole('heading', { name: '채팅' })).toBeInTheDocument();
  });

  it('signs up with an emailed code, then asks for a display name', async () => {
    const fetch = mockApi({
      'GET /auth/me': () => ({ status: 401 }),
      'POST /auth/email/start': () => ({ status: 204 }),
      'POST /auth/email/verify': (body) =>
        (body as { code: string }).code === '123456'
          ? {
              status: 200,
              body: { user: { id: 'u1', displayName: null, email: 'a@b.co' }, created: true },
            }
          : { status: 401, body: { message: 'Invalid or expired code' } },
      'PATCH /auth/me': (body) => ({
        status: 200,
        body: {
          id: 'u1',
          displayName: (body as { displayName: string }).displayName,
          email: 'a@b.co',
        },
      }),
    });
    const router = renderAt('/');

    fireEvent.change(await screen.findByLabelText('이메일로 로그인하거나 가입해요'), {
      target: { value: 'a@b.co' },
    });
    fireEvent.click(screen.getByRole('button', { name: '코드 받기' }));

    const codeInput = await screen.findByLabelText(/6자리 코드/);
    fireEvent.change(codeInput, { target: { value: '000000' } });
    fireEvent.click(screen.getByRole('button', { name: '로그인' }));
    expect(await screen.findByText(/코드가 맞지 않거나 만료됐어요/)).toBeInTheDocument();

    fireEvent.change(codeInput, { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: '로그인' }));

    fireEvent.change(await screen.findByLabelText('친구들에게 보일 이름을 정해 주세요'), {
      target: { value: '민지' },
    });
    fireEvent.click(screen.getByRole('button', { name: '시작하기' }));

    expect(await screen.findByRole('heading', { name: '채팅' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/');

    // Browsers use the HttpOnly cookie: credentials included, session delivered as a cookie.
    const verifyCall = fetch.mock.calls.find(([url]) => String(url).endsWith('/auth/email/verify'));
    expect(verifyCall?.[1]).toMatchObject({ credentials: 'include' });
    expect(JSON.parse(String(verifyCall?.[1]?.body))).toMatchObject({ delivery: 'cookie' });
  });

  it('keeps the session after a failed sign-out and lets the user retry', async () => {
    let attempts = 0;
    mockApi({
      'GET /auth/me': () => ({ status: 401 }),
      'POST /auth/sign-out': () => ({ status: ++attempts === 1 ? 503 : 204 }),
    });
    const router = renderAt('/sign-out');
    expect(await screen.findByText('로그아웃하지 못했어요.')).toBeInTheDocument();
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
      'POST /auth/sign-out': () => {
        signedIn = false;
        return { status: 204 };
      },
    });
    const router = renderAt('/sign-out');
    await waitFor(() => expect(router.state.location.pathname).toBe('/sign-in'));
    expect(await screen.findByLabelText('이메일로 로그인하거나 가입해요')).toBeInTheDocument();
  });
});
