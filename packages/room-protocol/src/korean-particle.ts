const particles = {
  '이/가': ['이', '가'],
  '을/를': ['을', '를'],
  '은/는': ['은', '는'],
  '와/과': ['과', '와'],
} as const;

/** Attach a particle based on the final Hangul syllable, skipping trailing punctuation. */
export function withKoreanParticle(label: string, pair: keyof typeof particles): string {
  const spoken = label.normalize('NFC').replace(/[\p{P}\s]+$/u, '');
  const last = spoken.charCodeAt(spoken.length - 1);
  // Each Hangul syllable has 28 possible final consonants, starting with none.
  const hasFinal = last >= 0xac00 && last <= 0xd7a3 && (last - 0xac00) % 28 !== 0;
  const [withFinal, withoutFinal] = particles[pair];
  return label + (hasFinal ? withFinal : withoutFinal);
}
