import { type ArgumentsHost, Catch, HttpException, HttpStatus, Logger } from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';

/**
 * Structured log lines for chat failures (constitution X). Only allowlisted fields, each checked
 * against a strict format, so message text, invite codes, tokens, SQL details and stacks from the
 * underlying error never reach the log.
 */
export function chatErrorLog(event: string, error: unknown, fields: Record<string, string> = {}) {
  const e = (typeof error === 'object' && error !== null ? error : {}) as Record<string, unknown>;
  const name = error instanceof Error ? error.name : undefined;
  return JSON.stringify({
    event,
    ...fields,
    error: typeof name === 'string' && /^[A-Za-z][A-Za-z0-9]{0,63}$/.test(name) ? name : 'unknown',
    prisma_code: typeof e.code === 'string' && /^P\d{4}$/.test(e.code) ? e.code : undefined,
  });
}

const INTERNAL_ERROR = {
  statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
  message: 'Internal server error',
};

/**
 * For chat HTTP routes. HTTP errors pass through unchanged. Anything else is logged with
 * `chatErrorLog` and answered with the same 500 body Nest uses for unhandled errors, instead of
 * Nest's raw dump of the error object.
 */
@Catch()
export class ChatHttpErrorFilter extends BaseExceptionFilter {
  private readonly logger = new Logger('RoomsController');

  override catch(exception: unknown, host: ArgumentsHost): void {
    if (exception instanceof HttpException) {
      super.catch(exception, host);
      return;
    }
    const route = host.getType() === 'http' ? routeOf(host) : 'unknown';
    this.logger.error(chatErrorLog('chat.http_failed', exception, { route }));
    super.catch(new HttpException(INTERNAL_ERROR, HttpStatus.INTERNAL_SERVER_ERROR), host);
  }
}

/** The matched route pattern (e.g. `/rooms/:roomId/messages`), never the raw URL. */
function routeOf(host: ArgumentsHost): string {
  const req = host.switchToHttp().getRequest<{ method?: string; route?: { path?: unknown } }>();
  const path = req.route?.path;
  const method =
    typeof req.method === 'string' && /^[A-Z]{3,7}$/.test(req.method) ? req.method : '';
  return typeof path === 'string' && /^[/:A-Za-z_-]{1,64}$/.test(path)
    ? `${method} ${path}`.trim()
    : 'unknown';
}
