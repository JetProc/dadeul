import { NotFoundException } from '@nestjs/common';
import type { Request } from 'express';

/**
 * `context.read` and sharing memories to a room (specs 041 FR-019, 040 FR-020). Off unless
 * `AI_OWNER_CONTEXT_ENABLED=1`. Every place that would reveal the feature asks here.
 */
export function ownerContextEnabled(): boolean {
  return process.env.AI_OWNER_CONTEXT_ENABLED === '1';
}

/**
 * Middleware for paths that exist only while the feature is on. It runs before the sign-in check,
 * so a switched-off path answers like an unknown one with or without a session.
 */
export function ownerContextPaths(req: Request, _res: unknown, next: () => void): void {
  if (!ownerContextEnabled())
    throw new NotFoundException(`Cannot ${req.method} ${req.originalUrl}`);
  next();
}
