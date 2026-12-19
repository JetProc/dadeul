import type { PrivateCard } from './coarsen.js';
import { findAccountNumbers } from './detectors/account.js';
import { findAddresses } from './detectors/address.js';
import { type CardField, findCardDisclosures } from './detectors/card.js';
import { findPhoneNumbers } from './detectors/phone.js';
import { DEFAULT_SHARED_TEXT_MIN_LENGTH, findSharedText } from './detectors/shared-text.js';
import type { TextSpan } from './detectors/span.js';

/**
 * Output filter (docs/product-spec.md §6 rule 3): every message a proxy or an agent wants to
 * post is checked before anyone sees it.
 *
 * - Phone numbers, street addresses and bank account numbers are replaced in place with a fixed
 *   placeholder (`redact`). The message still goes out, with a "server protected" chip.
 * - Values from the private part of the speaker's card and text copied from other rooms send
 *   the message to the owner for approval (`needs_approval`). Cutting them out could leave a
 *   misleading sentence, so the owner decides. Nothing is posted until they approve.
 * - `needs_approval` wins over `redact`. There is no separate "block": a held message that the
 *   owner does not approve is simply never posted.
 */

export const FindingKind = [
  'phone',
  'address',
  'account_number',
  'disclosure',
  'other_room',
] as const;
export type FindingKind = (typeof FindingKind)[number];

/** Kinds that are removed in place; every other kind needs the owner's approval. */
export type RedactedKind = Extract<FindingKind, 'phone' | 'address' | 'account_number'>;

export const OutputAction = ['allow', 'redact', 'needs_approval'] as const;
export type OutputAction = (typeof OutputAction)[number];

export interface OutputFinding extends TextSpan {
  kind: FindingKind;
  /** For `disclosure`: which private card field was revealed. */
  field?: CardField;
  /** Why it was caught, in English, for logs and the owner's audit view. */
  reason: string;
  /** Short Korean text for the green "server protected" chip, e.g. "전화번호 가림". */
  label: string;
}

export interface OutputDecision {
  action: OutputAction;
  /**
   * The text that may be posted: the input with phone numbers, addresses and account numbers
   * replaced by placeholders. For `needs_approval`, this is what gets posted once the owner
   * approves. For `allow`, the input unchanged.
   */
  text: string;
  /** Everything that was caught, in order of position in the input. Empty for `allow`. */
  findings: OutputFinding[];
}

export interface OutputContext {
  /** Private part of the speaker's delegation card (from `coarsenCard`). Omit for agents without one. */
  card?: PrivateCard<string | null>;
  /** Text from other rooms the speaker's agent can see. Copying from it needs approval. */
  otherRoomTexts?: readonly string[];
  /**
   * Text already public in this room, e.g. venue candidates shown by the server. Card values that
   * appear in it are not treated as disclosures.
   */
  allow?: readonly string[];
  /** Length of a copied run that counts as other-room content. Default 15 normalized characters. */
  otherRoomMinLength?: number;
}

/** Placeholders that replace redacted text. Fixed strings so the UI can style them. */
export const REDACTION_PLACEHOLDER: Readonly<Record<RedactedKind, string>> = Object.freeze({
  phone: '[전화번호 가림]',
  address: '[주소 가림]',
  account_number: '[계좌번호 가림]',
});

const REDACTED_KINDS: ReadonlySet<FindingKind> = new Set<RedactedKind>([
  'phone',
  'address',
  'account_number',
]);

const DESCRIBE: Record<Exclude<FindingKind, 'disclosure'>, { reason: string; label: string }> = {
  phone: { reason: 'Contains a phone number.', label: '전화번호 가림' },
  address: { reason: 'Contains a street address.', label: '주소 가림' },
  account_number: { reason: 'Contains a bank account number.', label: '계좌번호 가림' },
  other_room: { reason: 'Repeats content from another room.', label: '다른 방 내용' },
};

const DESCRIBE_FIELD: Record<CardField, { reason: string; label: string }> = {
  budget: { reason: "Reveals the owner's exact budget, which is private.", label: '금액 비공개' },
  busy_title: {
    reason: "Reveals the title of the owner's busy time, which is private.",
    label: '일정 이름 비공개',
  },
  food: {
    reason: "Reveals the owner's food restrictions, which are private.",
    label: '음식 정보 비공개',
  },
  origin: {
    reason: "Reveals the owner's departure station, which is private.",
    label: '출발지 비공개',
  },
  standing_rule: {
    reason: "Repeats the owner's private instructions to their proxy.",
    label: '요청 사항 비공개',
  },
};

/**
 * Check a message a proxy or agent wants to post. Pure and synchronous.
 */
export function checkOutput(text: string, context: OutputContext = {}): OutputDecision {
  const findings: OutputFinding[] = [];
  const push = (spans: TextSpan[], kind: Exclude<FindingKind, 'disclosure'>) => {
    for (const s of spans) findings.push({ ...s, kind, ...DESCRIBE[kind] });
  };

  push(findPhoneNumbers(text), 'phone');
  push(findAddresses(text), 'address');
  push(findAccountNumbers(text), 'account_number');
  if (context.card) {
    for (const d of findCardDisclosures(text, context.card, context.allow)) {
      findings.push({ ...d, kind: 'disclosure', ...DESCRIBE_FIELD[d.field] });
    }
  }
  if (context.otherRoomTexts?.length) {
    const minLength = context.otherRoomMinLength ?? DEFAULT_SHARED_TEXT_MIN_LENGTH;
    push(findSharedText(text, context.otherRoomTexts, minLength), 'other_room');
  }

  findings.sort((a, b) => a.start - b.start || b.end - a.end);
  if (findings.length === 0) return { action: 'allow', text, findings };

  const action: OutputAction = findings.some((f) => !REDACTED_KINDS.has(f.kind))
    ? 'needs_approval'
    : 'redact';
  return { action, text: redact(text, findings), findings };
}

/** Replace redactable findings with placeholders. Use the first placeholder for each union of overlapping spans. */
function redact(text: string, findings: readonly OutputFinding[]): string {
  let out = '';
  let at = 0;
  for (const f of findings) {
    if (!REDACTED_KINDS.has(f.kind)) continue;
    if (f.start < at) {
      at = Math.max(at, f.end);
      continue;
    }
    out += text.slice(at, f.start) + REDACTION_PLACEHOLDER[f.kind as RedactedKind];
    at = f.end;
  }
  return out + text.slice(at);
}
