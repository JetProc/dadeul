import { type ExecutionContext, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { type AuthedRequest, IS_PUBLIC } from './auth.decorators.js';
import { AuthGuard } from './auth.guard.js';
import type { SessionService } from './session.service.js';

const VALID = 'valid-token';
const sessions = {
  resolve: async (token?: string) => (token === VALID ? { userId: 'u1', sessionId: 's1' } : null),
} as unknown as SessionService;

function context(request: Partial<AuthedRequest>, isPublic = false): ExecutionContext {
  const handler = () => {};
  if (isPublic) Reflect.defineMetadata(IS_PUBLIC, true, handler);
  return {
    getType: () => 'http',
    getHandler: () => handler,
    getClass: () => class {},
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
}

const req = (headers: Record<string, string>, method = 'GET') =>
  ({ headers, method }) as unknown as AuthedRequest;

describe('AuthGuard', () => {
  const guard = new AuthGuard(new Reflector(), sessions);

  it('lets public routes through without credentials', async () => {
    await expect(guard.canActivate(context(req({}), true))).resolves.toBe(true);
  });

  it('rejects missing or unknown credentials with 401', async () => {
    await expect(guard.canActivate(context(req({})))).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(
      guard.canActivate(context(req({ authorization: 'Bearer nope' }))),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('attaches the user for a bearer token', async () => {
    const request = req({ authorization: `Bearer ${VALID}` }, 'POST');
    await expect(guard.canActivate(context(request))).resolves.toBe(true);
    expect(request.authUser).toEqual({ userId: 'u1', sessionId: 's1' });
  });

  it('accepts the session cookie', async () => {
    const request = req({ cookie: `other=1; dadeul_session=${VALID}` });
    await expect(guard.canActivate(context(request))).resolves.toBe(true);
    expect(request.authUser?.userId).toBe('u1');
  });

  it('blocks cookie-authenticated writes from origins that are not allowed', async () => {
    const cookie = `dadeul_session=${VALID}`;
    await expect(
      guard.canActivate(context(req({ cookie, origin: 'https://evil.example' }, 'POST'))),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      guard.canActivate(context(req({ cookie, origin: 'http://localhost:5173' }, 'POST'))),
    ).resolves.toBe(true);
  });
});
