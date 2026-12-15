import { createParamDecorator, type ExecutionContext, SetMetadata } from '@nestjs/common';
import type { Request } from 'express';
import type { AuthUser } from './auth.types.js';

export const IS_PUBLIC = 'dadeul:isPublic';

/** Skip the global auth guard for this route or controller. */
export const Public = () => SetMetadata(IS_PUBLIC, true);

export type AuthedRequest = Request & { authUser?: AuthUser };

/** The signed-in caller. Only valid on routes behind the auth guard. */
export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthUser => {
    const user = ctx.switchToHttp().getRequest<AuthedRequest>().authUser;
    if (!user) throw new Error('CurrentUser used on a route without the auth guard');
    return user;
  },
);
