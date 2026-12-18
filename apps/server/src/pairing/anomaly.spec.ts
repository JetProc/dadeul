import { describe, expect, it } from 'vitest';
import { bandOf } from './anomaly.js';

describe('anomaly IPv6 band normalization', () => {
  it('treats compressed IPv6 addresses in the same /48 as one band', () => {
    expect(bandOf('2001:db8::1')).toBe('2001:db8:0::/48');
    expect(bandOf('2001:db8::2')).toBe('2001:db8:0::/48');
    expect(bandOf('2001:0db8:0000::abcd')).toBe('2001:db8:0::/48');
    expect(bandOf('::1')).toBe(bandOf('::2'));
  });

  it('keeps different /48 IPv6 networks separate', () => {
    expect(bandOf('2001:db8:1::1')).not.toBe(bandOf('2001:db8:2::1'));
    expect(bandOf('2001:db8::1')).not.toBe(bandOf('2001:db9::1'));
  });

  it('keeps IPv4 /24 bands and mapped IPv4 behavior', () => {
    expect(bandOf('198.51.100.7')).toBe('198.51.100.0/24');
    expect(bandOf('198.51.100.99')).toBe('198.51.100.0/24');
    expect(bandOf('::ffff:198.51.100.7')).toBe('198.51.100.0/24');
    expect(bandOf('198.51.101.7')).not.toBe(bandOf('198.51.100.7'));
  });
});
