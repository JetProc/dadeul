import { describe, expect, it } from 'vitest';
import { normalizeProvider, providerNameOf } from './link.service.js';

describe('provider an assistant reports when exchanging a link (spec 035, P3)', () => {
  it('maps the launch display names to the same provider as their ids', () => {
    for (const [name, id] of [
      ['피클', 'pickle'],
      ['키링', 'keyring'],
      ['닷츠', 'dots'],
      ['뮤즈', 'muse'],
      ['듀엣', 'duet'],
      ['스파크', 'spark'],
      ['Spark', 'spark'],
      ['duet', 'duet'],
    ] as const) {
      expect(normalizeProvider(name)).toBe(id);
      expect(providerNameOf(normalizeProvider(name))).not.toBe('기타 AI');
    }
  });

  it('keeps unknown names as other', () => {
    for (const raw of ['기타 AI', '클로드', '', 3, undefined])
      expect(normalizeProvider(raw)).toBe('other');
  });
});
