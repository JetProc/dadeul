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

function renderRule(
  result: NonNullable<ReturnType<typeof evaluateSituationCardRule>>,
  card: CoarsenedCard,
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
  card: CoarsenedCard,
  classified: Question,
  question: string,
  roomPrivateCards: readonly PrivateCard[],
):
  | { status: 'checked'; text: string; rule: string }
  | { status: 'blocked' | 'unavailable' | 'no_match' } {
  try {
    const cards = [card.private, ...roomPrivateCards];
    const guardOptions = { cards, hiddenValues: collectPrivateCardValues(cards) };
    if (
      checkGuardInput([{ source: 'question', text: question }], guardOptions).verdict !== 'allow'
    ) {
      return { status: 'blocked' };
    }
    const result = evaluateSituationCardRule(card, classified);
    if (!result) return { status: 'no_match' };
    const text = renderRule(result, card);
    if (!text) return { status: 'no_match' };
    if (PUBLIC_LINK.test(text) || checkGuardOutput(text, guardOptions).verdict !== 'allow') {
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
