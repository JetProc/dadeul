import { fireEvent, screen, waitFor } from '@testing-library/react';
import { ApiError, apiFetch, setCsrfToken } from '../api/http';
import { mockApi } from '../test/fetch-mock';
import { renderAt } from '../test/render';
import { isPhotoLockedError } from './ProfilePhotoEditor';

const me = { id: 'u1', displayName: '하늘', email: null };
async function openSettings(photoId?: string) {
  const request = mockApi({
    'GET /auth/me': () => ({ status: 200, body: { ...me, photoId } }),
    'GET /agent-connections': () => ({ status: 200, body: [] }),
    'DELETE /auth/me/photo': () => ({ status: 204 }),
  });
  renderAt('/settings/account');
  const trigger = await screen.findByRole('button', { name: '프로필 사진 수정' });
  fireEvent.click(trigger);
  return { request, trigger };
}

it('rejects an unsupported file before uploading and closes without changing the account', async () => {
  const { request } = await openSettings();
  const file = new File(['data'], 'bad.svg', { type: 'image/svg+xml' });
  fireEvent.change(screen.getByLabelText('사진 파일'), { target: { files: [file] } });
  expect(await screen.findByRole('alert')).toHaveTextContent('10MB');
  expect(screen.queryByRole('button', { name: '기본 이미지로 변경' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '닫기' }));
  expect(request.mock.calls.every(([, init]) => init?.method === 'GET')).toBe(true);
});

it('removes the saved photo and falls back to the felt avatar when the image is unavailable', async () => {
  const { request, trigger } = await openSettings('abc');
  expect(trigger.querySelector('.felt-person-avatar svg')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '기본 이미지로 변경' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  expect(
    request.mock.calls.some(
      ([url, init]) => String(url).endsWith('/auth/me/photo') && init?.method === 'DELETE',
    ),
  ).toBe(true);
  fireEvent.click(trigger);
  expect(screen.queryByRole('button', { name: '기본 이미지로 변경' })).not.toBeInTheDocument();
});

it('leaves multipart boundaries to the browser and sends session credentials', async () => {
  const send = vi.fn(
    async (_url: string, _init: RequestInit) => new Response(null, { status: 204 }),
  );
  vi.stubGlobal('fetch', send);
  const form = new FormData();
  form.append('photo', new Blob(['example']), 'profile.jpg');
  await apiFetch('/auth/me/photo', { method: 'PUT', body: form });
  const init = send.mock.calls[0]?.[1];
  expect(init?.body).toBe(form);
  expect(init?.credentials).toBe('include');
  expect(new Headers(init?.headers).has('Content-Type')).toBe(false);
});

it('sends the session CSRF token when saving and removing the photo', async () => {
  const send = vi.fn(
    async (_url: string, _init: RequestInit) => new Response(null, { status: 204 }),
  );
  vi.stubGlobal('fetch', send);
  setCsrfToken('example-csrf');
  try {
    await apiFetch('/auth/me/photo', { method: 'PUT', body: new FormData() });
    await apiFetch('/auth/me/photo', { method: 'DELETE' });
  } finally {
    setCsrfToken(null);
  }
  expect(send).toHaveBeenCalledTimes(2);
  for (const [, init] of send.mock.calls)
    expect(new Headers(init.headers).get('X-CSRF-Token')).toBe('example-csrf');
});

it('lets the user retry a failed photo removal without dismissing the sheet', async () => {
  let calls = 0;
  mockApi({
    'GET /auth/me': () => ({ status: 200, body: { ...me, photoId: 'abc' } }),
    'GET /agent-connections': () => ({ status: 200, body: [] }),
    'DELETE /auth/me/photo': () => ({ status: ++calls === 1 ? 503 : 204 }),
  });
  renderAt('/settings/account');
  fireEvent.click(await screen.findByRole('button', { name: '프로필 사진 수정' }));
  const remove = screen.getByRole('button', { name: '기본 이미지로 변경' });
  fireEvent.click(remove);
  expect(await screen.findByRole('alert')).toHaveTextContent('다시 시도');
  fireEvent.click(remove);
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  expect(calls).toBe(2);
});

it('saves the picked felt color with the name and shows it on the profile', async () => {
  const request = mockApi({
    'GET /auth/me': () => ({ status: 200, body: { ...me, avatarColor: 1 } }),
    'GET /agent-connections': () => ({ status: 200, body: [] }),
    'PATCH /auth/me': () => ({ status: 200, body: { ...me, avatarColor: 5 } }),
  });
  renderAt('/settings/account');
  fireEvent.click(await screen.findByRole('button', { name: '수정' }));
  const teal = screen.getByRole('button', { name: '청록' });
  fireEvent.click(teal);
  expect(teal).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(screen.getByRole('button', { name: '저장' }));
  await waitFor(() =>
    expect(
      screen.getByRole('button', { name: '프로필 사진 수정' }).querySelector('.bg-person-5'),
    ).toBeInTheDocument(),
  );
  const patch = request.mock.calls.find(([, init]) => init?.method === 'PATCH');
  expect(JSON.parse(String(patch?.[1]?.body))).toEqual({ displayName: '하늘', avatarColor: 5 });
});

it('tells a review session before any upload that its photo cannot change', async () => {
  const request = mockApi({
    'GET /auth/me': () => ({
      status: 200,
      body: { ...me, reviewExemptRoomIds: ['r_review'] },
    }),
    'GET /agent-connections': () => ({ status: 200, body: [] }),
  });
  renderAt('/settings/account');
  fireEvent.click(await screen.findByRole('button', { name: '프로필 사진 수정' }));
  const dialog = await screen.findByRole('dialog');
  expect(dialog).toHaveTextContent('이 계정에서는 사진을 바꿀 수 없어요.');
  expect(screen.queryByRole('button', { name: '사진 선택' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: '기본 이미지로 변경' })).not.toBeInTheDocument();
  expect(dialog).not.toHaveTextContent('다시 시도');
  expect(request.mock.calls.every(([, init]) => (init?.method ?? 'GET') === 'GET')).toBe(true);
});

it('keeps the photo controls for an ordinary account', async () => {
  await openSettings('abc');
  expect(screen.getByRole('button', { name: '사진 선택' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: '기본 이미지로 변경' })).toBeInTheDocument();
  expect(screen.queryByText('이 계정에서는 사진을 바꿀 수 없어요.')).not.toBeInTheDocument();
});

it('shows the account notice instead of a retry when the server refuses this account', async () => {
  mockApi({
    'GET /auth/me': () => ({ status: 200, body: { ...me, photoId: 'abc' } }),
    'GET /agent-connections': () => ({ status: 200, body: [] }),
    'DELETE /auth/me/photo': () => ({
      status: 403,
      body: { message: 'Forbidden', statusCode: 403 },
    }),
  });
  renderAt('/settings/account');
  fireEvent.click(await screen.findByRole('button', { name: '프로필 사진 수정' }));
  fireEvent.click(screen.getByRole('button', { name: '기본 이미지로 변경' }));
  const dialog = screen.getByRole('dialog');
  await waitFor(() => expect(dialog).toHaveTextContent('이 계정에서는 사진을 바꿀 수 없어요.'));
  expect(dialog).not.toHaveTextContent('다시 시도');
  expect(screen.queryByRole('button', { name: '사진 선택' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: '기본 이미지로 변경' })).not.toBeInTheDocument();
});

it('still offers a retry when the server refuses the request for a CSRF reason', async () => {
  mockApi({
    'GET /auth/me': () => ({ status: 200, body: { ...me, photoId: 'abc' } }),
    'GET /agent-connections': () => ({ status: 200, body: [] }),
    'DELETE /auth/me/photo': () => ({
      status: 403,
      body: { error: 'csrf_forbidden', message: 'Forbidden', statusCode: 403 },
    }),
  });
  renderAt('/settings/account');
  fireEvent.click(await screen.findByRole('button', { name: '프로필 사진 수정' }));
  fireEvent.click(screen.getByRole('button', { name: '기본 이미지로 변경' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('다시 시도');
  expect(screen.getByRole('button', { name: '기본 이미지로 변경' })).toBeInTheDocument();
});

it('treats only the bare 403 as an account that cannot change its photo', () => {
  const bare = { message: 'Forbidden', statusCode: 403 };
  expect(isPhotoLockedError(new ApiError(403, 'Forbidden', bare))).toBe(true);
  expect(
    isPhotoLockedError(new ApiError(403, 'Forbidden', { ...bare, error: 'origin_forbidden' })),
  ).toBe(false);
  expect(
    isPhotoLockedError(new ApiError(403, 'Origin not allowed', { message: 'Origin not allowed' })),
  ).toBe(false);
  expect(isPhotoLockedError(new ApiError(503, 'Service Unavailable', bare))).toBe(false);
  expect(isPhotoLockedError(new Error('Forbidden'))).toBe(false);
});
