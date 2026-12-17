import { fireEvent, screen } from '@testing-library/react';
import { mockApi } from '../test/fetch-mock';
import { renderAt } from '../test/render';

const me = { id: 'u_gaon', displayName: '가온', email: null };
const options = { providers: ['kakao', 'google'], migration: false };

describe('AccountSettingsPage (내 정보)', () => {
  it('shows profile, account linking, logout above withdrawal and no back link', async () => {
    mockApi({
      'GET /auth/me': () => ({ status: 200, body: me }),
      'GET /auth/public-options': () => ({ status: 200, body: options }),
    });
    renderAt('/settings/account');
    expect(await screen.findByRole('heading', { name: '내 정보' })).toBeInTheDocument();
    expect(await screen.findByText('가온')).toBeInTheDocument();
    expect(screen.getByText('다들 계정')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '채팅으로 돌아가기' })).not.toBeInTheDocument();

    const linkTitle = screen.getByRole('heading', { name: '로그인 계정 연결' });
    const connect = await screen.findByRole('button', { name: '카카오로 연결하기' });
    const logout = screen.getByRole('link', { name: '로그아웃' });
    const withdraw = screen.getByRole('button', { name: '계정 탈퇴' });
    expect(logout).toHaveAttribute('href', '/sign-out');
    expect(logout).toHaveClass('min-h-12');
    expect(
      linkTitle.compareDocumentPosition(connect) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(connect.compareDocumentPosition(logout) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(
      logout.compareDocumentPosition(withdraw) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(screen.queryByText(/안읽음/)).not.toBeInTheDocument();
  });

  it('keeps the social link failure alert and confirms before withdrawal', async () => {
    const remove = vi.fn(() => ({ status: 204 }));
    mockApi({
      'GET /auth/me': () => ({ status: 200, body: me }),
      'GET /auth/public-options': () => ({ status: 200, body: options }),
      'DELETE /auth/me': remove,
    });
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    renderAt('/settings/account?social=failed');
    expect(await screen.findByRole('alert')).toHaveTextContent('계정을 연결하지 못했어요.');
    fireEvent.click(screen.getByRole('button', { name: '계정 탈퇴' }));
    expect(remove).not.toHaveBeenCalled();
  });
});
