import { DEFAULT_DISCLOSURE_LEVELS } from '@dadeul/privacy-guard';

/** Build a web save from a fresh room or the last levels read in the test. */
export function privacyEdit<T extends object>(
  levels: T,
  previous: object = DEFAULT_DISCLOSURE_LEVELS,
) {
  const expectedLevels = Object.fromEntries(
    Object.entries(previous).filter(([item]) => Object.hasOwn(levels, item)),
  );
  return { levels, expectedLevels };
}
