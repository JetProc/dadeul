import { cleanup, fireEvent, screen } from '@testing-library/react';
import { mockApi } from '../test/fetch-mock';
import { renderAt } from '../test/render';

const me = { id: 'u_gaon', displayName: '가온', email: null };
const options = { providers: ['kakao', 'google'], migration: false };

describe('AccountSettingsPage (내 정보)', () => {
  it('shows profile, then logout and withdrawal at the bottom with no sign-in or link UI', async () => {
    mockApi({
      'GET /auth/me': () => ({ status: 200, body: me }),
      'GET /auth/public-options': () => ({ status: 200, body: options }),
      'GET /agent-connections': () => ({ status: 200, body: [] }),
    });
    renderAt('/settings/account');
    expect(await screen.findByRole('heading', { name: '내 정보' })).toBeInTheDocument();
    expect(await screen.findByText('가온')).toBeInTheDocument();
    expect(screen.getByText('다들 계정')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '채팅으로 돌아가기' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: '로그인 계정 연결' })).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /카카오로 연결하기|Google로 연결하기/ }),
    ).not.toBeInTheDocument();

    const main = screen.getByRole('main');
    expect(main.querySelector('a[href="/hello"]')).toBeNull();
    expect(screen.queryByText('다들 소개 · 오픈소스 안내')).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /다들 소개|오픈소스 안내/ })).not.toBeInTheDocument();
    expect([...main.querySelectorAll('a')].map((link) => link.getAttribute('href'))).toEqual([
      '/sign-out',
    ]);

    const logout = screen.getByRole('link', { name: '로그아웃' });
    const withdraw = screen.getByRole('button', { name: '계정 탈퇴' });
    expect(logout).toHaveAttribute('href', '/sign-out');
    expect(logout).toHaveClass('min-h-12');
    // The irreversible action comes last and in the danger color (screen review 2026-12-21).
    expect(
      logout.compareDocumentPosition(withdraw) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(withdraw).toHaveClass('text-danger');
    const interactive = [...screen.getByRole('main').querySelectorAll('a, button')];
    expect(interactive.at(-1)).toBe(withdraw);
    expect(screen.queryByText(/안읽음/)).not.toBeInTheDocument();
  });

  it('shows no link state alert while signed in and confirms before withdrawal', async () => {
    const remove = vi.fn(() => ({ status: 204 }));
    mockApi({
      'GET /auth/me': () => ({ status: 200, body: me }),
      'GET /auth/public-options': () => ({ status: 200, body: options }),
      'GET /agent-connections': () => ({ status: 200, body: [] }),
      'DELETE /auth/me': remove,
    });
    renderAt('/settings/account?social=failed');
    expect(await screen.findByText('가온')).toBeInTheDocument();
    expect(screen.queryByText('계정을 연결하지 못했어요.')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /카카오|Google/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '계정 탈퇴' }));
    expect(screen.getByRole('alertdialog')).toHaveAccessibleName(/계정을 영구 삭제/);
    const cancel = screen.getByRole('button', { name: '취소' });
    expect(cancel).toHaveFocus();
    fireEvent.click(cancel);
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(remove).not.toHaveBeenCalled();
  });
});

describe('AccountSettingsPage Stitch design (spec 034 US6)', () => {
  const connection = {
    id: 'g1',
    provider: 'pickle',
    provider_name: '피클',
    transport: 'pairing_code',
    provider_verified: false,
    scopes: [],
    created_at: '2026-12-16T00:00:00.000Z',
    last_used_at: null,
  };

  it('shows the connected AI summary only when a connection exists and hides unsupported toggles', async () => {
    mockApi({
      'GET /auth/me': () => ({ status: 200, body: me }),
      'GET /auth/public-options': () => ({ status: 200, body: options }),
      'GET /agent-connections': () => ({ status: 200, body: [connection] }),
    });
    renderAt('/settings/account');
    expect(await screen.findByRole('heading', { name: '내 정보' })).toHaveClass(
      'font-title',
      'text-title',
    );
    expect(screen.queryByRole('heading', { name: '로그인 계정 연결' })).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /카카오로 연결하기|Google로 연결하기/ }),
    ).not.toBeInTheDocument();
    const summary = await screen.findByRole('link', { name: /피클/ });
    expect(summary).toHaveAttribute('href', '/settings/agents/connect');
    expect(summary).toHaveTextContent('AI');
    expect(summary).toHaveTextContent('연결됨');
    expect(summary).toHaveTextContent('피클과 연동 중');
    const main = screen.getByRole('main');
    expect(main.querySelector('a[href="/hello"]')).toBeNull();
    expect(screen.queryByRole('link', { name: /다들 소개|오픈소스 안내/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
    expect(screen.queryByText('새 방 일정 공개')).not.toBeInTheDocument();
  });

  it('hides the AI summary when there is no connection', async () => {
    mockApi({
      'GET /auth/me': () => ({ status: 200, body: me }),
      'GET /auth/public-options': () => ({ status: 200, body: options }),
      'GET /agent-connections': () => ({ status: 200, body: [] }),
    });
    renderAt('/settings/account');
    expect(await screen.findByText('가온')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /연동 중/ })).not.toBeInTheDocument();
  });

  it('edits the display name inline through the existing profile endpoint', async () => {
    const patch = vi.fn((body: unknown) => ({
      status: 200,
      body: { ...me, displayName: (body as { displayName: string }).displayName },
    }));
    mockApi({
      'GET /auth/me': () => ({ status: 200, body: me }),
      'GET /auth/public-options': () => ({ status: 200, body: options }),
      'GET /agent-connections': () => ({ status: 200, body: [] }),
      'PATCH /auth/me': patch,
    });
    renderAt('/settings/account');
    fireEvent.click(await screen.findByRole('button', { name: '수정' }));
    const input = screen.getByLabelText('표시 이름');
    fireEvent.change(input, { target: { value: '가온이' } });
    fireEvent.submit(input.closest('form') as HTMLFormElement);
    await screen.findByText('가온이');
    expect(patch).toHaveBeenCalledWith({ displayName: '가온이' });
  });

  it('uses compact inline buttons and hides 수정 while editing, keeping focus in the form', async () => {
    mockApi({
      'GET /auth/me': () => ({ status: 200, body: me }),
      'GET /auth/public-options': () => ({ status: 200, body: options }),
      'GET /agent-connections': () => ({ status: 200, body: [] }),
    });
    renderAt('/settings/account');
    const edit = await screen.findByRole('button', { name: '수정' });
    expect(edit).toHaveClass('felt-compact');
    fireEvent.click(edit);
    expect(screen.queryByRole('button', { name: '수정' })).toBeNull();
    expect(screen.getByLabelText('표시 이름')).toHaveFocus();
    expect(screen.getByRole('button', { name: '저장' })).toHaveClass('felt-compact');
    fireEvent.click(screen.getByRole('button', { name: '취소' }));
    expect(screen.getByRole('button', { name: '수정' })).toHaveFocus();
  });
});

describe('AccountSettingsPage remaining public links (spec 034 US6.6)', () => {
  it('keeps privacy, terms and support routes and links unchanged', async () => {
    renderAt('/privacy');
    expect(await screen.findByRole('heading', { name: '개인정보 처리방침' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '개인정보 처리방침' })).toHaveAttribute(
      'href',
      '/privacy',
    );
    expect(screen.getByRole('link', { name: '이용약관' })).toHaveAttribute('href', '/terms');
    expect(screen.getByRole('link', { name: '고객지원' })).toHaveAttribute('href', '/support');
    cleanup();

    renderAt('/terms');
    expect(await screen.findByRole('heading', { name: '이용약관' })).toBeInTheDocument();
    cleanup();

    renderAt('/support');
    expect(await screen.findByRole('heading', { name: '고객지원' })).toBeInTheDocument();
  });
});
