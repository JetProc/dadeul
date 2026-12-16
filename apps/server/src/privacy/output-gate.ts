import { checkOutput, type OutputDecision, type OutputFinding } from '@dadeul/privacy-guard';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { OutputContextBuilder, type Speaker } from './output-context.js';

/**
 * Thrown when the output filter could not decide (spec 011 FR-006). Nothing is posted. The
 * message is fixed so it carries no text or values to the caller.
 */
export class OutputGateFailedError extends Error {
  constructor() {
    super('Output check unavailable');
    this.name = 'OutputGateFailedError';
  }
}

export type GateResult =
  | { outcome: 'decided'; decision: OutputDecision }
  /** A proxy whose card has expired may not speak (D-16 a). */
  | { outcome: 'card_expired' };

/** Kinds replaced in place; only their labels go on the "server protected" chip. */
const REDACTED: ReadonlySet<OutputFinding['kind']> = new Set([
  'phone',
  'address',
  'account_number',
]);

/** Chip labels for a decision, in order, without duplicates. */
export function protectionLabels(findings: readonly OutputFinding[]): string[] {
  return [...new Set(findings.filter((f) => REDACTED.has(f.kind)).map((f) => f.label))];
}

/**
 * Runs `checkOutput` with a server-built context (spec 011). Fails closed: any error while
 * building the context or checking becomes `OutputGateFailedError`.
 */
@Injectable()
export class OutputGate {
  private readonly logger = new Logger('OutputGate');

  constructor(@Inject(OutputContextBuilder) private readonly contexts: OutputContextBuilder) {}

  async check(
    speaker: Speaker & { authorKind: 'proxy' | 'agent' },
    text: string,
  ): Promise<GateResult> {
    try {
      const { context, cardExpired } = await this.contexts.build(speaker);
      if (cardExpired && speaker.authorKind === 'proxy') return { outcome: 'card_expired' };
      return { outcome: 'decided', decision: checkOutput(text, context) };
    } catch (error) {
      const e = (typeof error === 'object' && error !== null ? error : {}) as Record<
        string,
        unknown
      >;
      this.logger.error(
        JSON.stringify({
          event: 'output_gate.failed',
          room_id: speaker.roomId,
          author_kind: speaker.authorKind,
          prisma_code: typeof e.code === 'string' && /^P\d{4}$/.test(e.code) ? e.code : undefined,
        }),
      );
      throw new OutputGateFailedError();
    }
  }
}
