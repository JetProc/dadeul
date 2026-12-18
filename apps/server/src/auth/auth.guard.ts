import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { webOrigins } from '../env.js';
import { csrfTokenFor } from '../pairing/join-secret.js';
import { type AuthedRequest, IS_PUBLIC } from './auth.decorators.js';
import { extractCredential } from './credentials.js';
import { SessionService } from './session.service.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Global HTTP guard: every route needs a valid session unless marked `@Public()`.
 * Cookie-authenticated writes must also come from an allowed web origin (CSRF defence on top of
 * SameSite=Lax); bearer tokens are not sent automatically by browsers, so they skip that check.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(SessionService) private readonly sessions: SessionService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return true;
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;
    const request = context.switchToHttp().getRequest<AuthedRequest>();
    const credential = extractCredential(request.headers);
    const user = credential ? await this.sessions.resolve(credential.token) : null;
    if (!credential || !user) throw new UnauthorizedException();
    request.authUser = user;
    (request as AuthedRequest & { csrfToken?: string }).csrfToken = csrfTokenFor(credential.token);

    if (credential.source === 'cookie' && !SAFE_METHODS.has(request.method)) {
      const origin = request.headers.origin;
      if (origin && !webOrigins().includes(origin))
        throw new ForbiddenException('Origin not allowed');
    }
    return true;
  }
}
