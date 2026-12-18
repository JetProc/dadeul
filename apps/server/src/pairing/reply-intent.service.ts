import { Inject, Injectable } from '@nestjs/common';
import { randomSecret } from '../auth/crypto.js';
import { CLOCK, type Clock } from '../common/clock.js';

export const REPLY_INTENT_COOKIE = 'dadeul_reply_intent';
export const REPLY_INTENT_TTL_SECONDS = 10 * 60;
const MAX_INTENTS = 5_000;
const REF_PATTERN = /^[A-Za-z0-9._~-]{1,1024}$/;

interface Intent {
  replyRef: string;
  expiresAt: number;
}

/**
 * Short-lived server-side storage for a signed-out reply confirmation return (spec 035).
 * The browser only keeps an opaque random HttpOnly cookie; the reply reference never appears in
 * a login URL, social nextPath, browser history, localStorage or logs.
 */
@Injectable()
export class ReplyIntentService {
  private readonly intents = new Map<string, Intent>();

  constructor(@Inject(CLOCK) private readonly clock: Clock) {}

  create(rawReplyRef: unknown): string | null {
    if (typeof rawReplyRef !== 'string') return null;
    const replyRef = rawReplyRef.trim();
    if (!REF_PATTERN.test(replyRef)) return null;
    const now = this.clock.now().getTime();
    for (const [id, intent] of this.intents) {
      if (intent.expiresAt <= now) this.intents.delete(id);
    }
    if (this.intents.size >= MAX_INTENTS) {
      const oldest = this.intents.keys().next().value;
      if (oldest !== undefined) this.intents.delete(oldest);
    }
    const id = randomSecret(24);
    this.intents.set(id, { replyRef, expiresAt: now + REPLY_INTENT_TTL_SECONDS * 1000 });
    return id;
  }

  resolve(rawId: string | undefined): string | null {
    if (!rawId || rawId.length > 128) return null;
    const intent = this.intents.get(rawId);
    if (!intent) return null;
    if (intent.expiresAt <= this.clock.now().getTime()) {
      this.intents.delete(rawId);
      return null;
    }
    return intent.replyRef;
  }
}
