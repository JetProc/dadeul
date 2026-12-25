import { checkRuleText, collectPrivateCardValues, containsHiddenValue } from './ai-guard.js';
import type { PrivateCard, PublicCard } from './coarsen.js';
import { findMoneyAmounts } from './detectors/money.js';

/** What one member keeps hidden from the room, and what they chose to show it. */
export interface MemberHiddenValues {
  ownerId: string;
  cards: readonly PrivateCard<string | null>[];
  publicCards: readonly PublicCard<string | null>[];
  memoryValues: readonly string[];
  /** Memories their owner shared to this room: open there, like a public card value. */
  publicMemories?: readonly string[];
}

export interface HiddenOutputOptions {
  members: readonly MemberHiddenValues[];
  /** Owner of the speaking AI. Without it every match counts as the speaker's own. */
  speakerId?: string | undefined;
  /** Text the room can already see: people's messages, server notices, names and titles. */
  visibleTexts?: readonly string[];
  /** The text joins answers that several AIs already passed on their own. */
  combined?: boolean;
}

/** `own`: the speaker's owner hides it. `other`: only other members hide it. */
export type HiddenOutputVerdict = 'clear' | 'own' | 'other';

/**
 * Judge hidden values in text an AI wrote (spec 039 FR-012). An AI may know its owner's
 * circumstances, so the owner's values never pass. The server never gives an AI another member's
 * values, so repeating a word the room already sees reveals nothing, while refusing it would tell
 * the room that someone hides it. A word nobody has used yet stays blocked.
 */
export function checkHiddenOutput(text: string, options: HiddenOutputOptions): HiddenOutputVerdict {
  const shown = options.members.flatMap(publicTexts);
  const visible = [...(options.visibleTexts ?? []), ...shown];
  let verdict: HiddenOutputVerdict = 'clear';
  for (const member of options.members) {
    const own =
      !options.combined &&
      (options.speakerId === undefined || options.speakerId === member.ownerId);
    const known = own ? publicTexts(member) : visible;
    if (!revealsUnseen(text, member, known)) continue;
    if (own) return 'own';
    verdict = 'other';
  }
  return verdict;
}

function publicTexts({ publicCards, publicMemories }: MemberHiddenValues): string[] {
  return [...publicCardTexts(publicCards), ...(publicMemories ?? [])];
}

function publicCardTexts(cards: readonly PublicCard<string | null>[]): string[] {
  return cards.flatMap((card) => [
    ...collectPrivateCardValues([card]),
    ...(card.budget?.per_person_max ? [`${card.budget.per_person_max}원`] : []),
  ]);
}

function revealsUnseen(text: string, member: MemberHiddenValues, known: readonly string[]) {
  const unseen = (value: string) => !known.some((seen) => containsHiddenValue(seen, [value]));
  const cards = member.cards.map((card) => unseenCard(card, unseen, known));
  return checkRuleText(text, 'output', {
    hiddenValues: collectPrivateCardValues(cards),
    strictHiddenValues: member.memoryValues.filter(unseen),
    cards,
  }).some(({ category }) => category === 'hidden_value' || category === 'private_data');
}

function unseenCard(
  card: PrivateCard<string | null>,
  unseen: (value: string) => boolean,
  known: readonly string[],
): PrivateCard<string | null> {
  const { budget, origin, ...rest } = card;
  const max = budget?.per_person_max;
  const budgetSeen =
    max !== undefined && known.some((t) => findMoneyAmounts(t).some((m) => m.amount === max));
  return {
    ...rest,
    ...(budget && !budgetSeen ? { budget } : {}),
    ...(origin && unseen(origin.station) ? { origin } : {}),
    busy_reasons: (card.busy_reasons ?? []).filter((b) => unseen(b.title)),
    food: {
      avoid: (card.food?.avoid ?? []).filter(unseen),
      like: (card.food?.like ?? []).filter(unseen),
    },
    tastes: {
      like: (card.tastes?.like ?? []).filter(unseen),
      dislike: (card.tastes?.dislike ?? []).filter(unseen),
    },
    routines: (card.routines ?? []).filter((r) => r.label !== undefined && unseen(r.label)),
    remember: (card.remember ?? []).filter((item) => unseen(item.text)),
    standing_rules: (card.standing_rules ?? []).filter(unseen),
  };
}
