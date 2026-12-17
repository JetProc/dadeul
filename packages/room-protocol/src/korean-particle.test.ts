import { describe, expect, it } from 'vitest';
import { connectFailureMessage } from './connect.js';
import { withKoreanParticle } from './korean-particle.js';

describe('withKoreanParticle', () => {
  it.each([
    ['이/가', '피클이', '제미나이가', 'Claude가'],
    ['을/를', '피클을', '제미나이를', 'Claude를'],
    ['은/는', '피클은', '제미나이는', 'Claude는'],
    ['와/과', '피클과', '제미나이와', 'Claude와'],
  ] as const)('selects %s based on the last syllable', (pair, withFinal, withoutFinal, latin) => {
    expect(withKoreanParticle('피클', pair)).toBe(withFinal);
    expect(withKoreanParticle('제미나이', pair)).toBe(withoutFinal);
    expect(withKoreanParticle('Claude', pair)).toBe(latin);
  });

  it('checks the spoken syllable inside a parenthesized label', () => {
    expect(withKoreanParticle('내 AI(피클)', '이/가')).toBe('내 AI(피클)이');
    const decomposed = '피클'.normalize('NFD');
    expect(withKoreanParticle(decomposed, '이/가')).toBe(`${decomposed}이`);
  });
});

describe('connectFailureMessage', () => {
  it('renders the connected assistant with its particle, including when the name is missing', () => {
    expect(connectFailureMessage('other_assistant_connected', '피클')).toBe(
      '이미 피클이 연결되어 있어요. 먼저 연결을 지운 뒤 다시 시도해 주세요.',
    );
    expect(connectFailureMessage('other_assistant_connected', '')).toBe(
      '이미 다른 비서가 연결되어 있어요. 먼저 연결을 지운 뒤 다시 시도해 주세요.',
    );
  });
});
