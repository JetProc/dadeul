import {
  type CoarsenedCard,
  checkGuardInput,
  checkGuardOutput,
  checkOutput,
  collectPrivateCardValues,
  evaluateSituationCardRule,
  type PrivateCard,
} from '@dadeul/privacy-guard';

const PUBLIC_LINK = /(?:\b[a-z][a-z0-9+.-]*:\/\/|\bwww\.|\]\s*\(|\b(?:javascript|data):)/iu;

type Question = Parameters<typeof evaluateSituationCardRule>[1];

function foodQuestionInputCards(
  privateCard: PrivateCard<string | null>,
  roomPrivateCards: readonly PrivateCard<string | null>[],
  name: string,
): PrivateCard<string | null>[] {
  if (!privateCard.food) return [privateCard, ...roomPrivateCards];
  const normalizeName = (value: string) => value.trim().normalize('NFC').toLowerCase();
  const requested = normalizeName(name);
  const otherFood = (value: string) => normalizeName(value) !== requested;
  return [
    {
      ...privateCard,
      food: {
        avoid: privateCard.food.avoid.filter(otherFood),
        like: privateCard.food.like.filter(otherFood),
      },
    },
    ...roomPrivateCards,
  ];
}

function renderRule(
  result: NonNullable<ReturnType<typeof evaluateSituationCardRule>>,
  card: CoarsenedCard<string | null>,
): string | undefined {
  if ('text' in result) return result.text;
  switch (result.field) {
    case 'remember':
      return result.indices
        .map((index) => card.public.remember?.[index]?.text)
        .filter(Boolean)
        .join('\n');
    case 'tastes':
      return card.public.tastes?.like.join(', ');
    case 'food':
      return card.public.food?.avoid.join(', ');
  }
}

/** Local rendering and checks only. The sender must still enforce speech permissions and
 * verify that the card and the room membership are current at publication. */
export function localSituationRuleAnswer(
  card: CoarsenedCard<string | null>,
  classified: Question,
  question: string,
  roomPrivateCards: readonly PrivateCard<string | null>[],
):
  | { status: 'checked'; text: string; rule: string }
  | { status: 'blocked' | 'unavailable' | 'no_match' } {
  try {
    const cards = [card.private, ...roomPrivateCards];
    const result = evaluateSituationCardRule(card, classified);
    // R2 only returns a fixed verdict. Let its named food reach the local input check as a
    // question term, while protecting other fields, other members and the unmodified output.
    const inputCards =
      classified.kind === 'food' && result?.rule === 'R2'
        ? foodQuestionInputCards(card.private, roomPrivateCards, classified.name)
        : cards;
    if (
      checkGuardInput([{ source: 'question', text: question }], {
        cards: inputCards,
        hiddenValues: collectPrivateCardValues(inputCards),
      }).verdict !== 'allow'
    ) {
      return { status: 'blocked' };
    }
    if (!result) return { status: 'no_match' };
    const text = renderRule(result, card);
    if (!text) return { status: 'no_match' };
    if (
      PUBLIC_LINK.test(text) ||
      checkGuardOutput(text, {
        cards,
        hiddenValues: collectPrivateCardValues(cards),
      }).verdict !== 'allow'
    ) {
      return { status: 'blocked' };
    }
    const filtered = checkOutput(text, { card: card.private });
    return filtered.action === 'needs_approval'
      ? { status: 'blocked' }
      : { status: 'checked', text: filtered.text, rule: result.rule };
  } catch {
    return { status: 'unavailable' };
  }
}
