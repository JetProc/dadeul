import { describe, expect, it } from 'vitest';
import { toIcs } from './scheduling.service.js';

describe('toIcs text escaping (RFC 5545 3.3.11)', () => {
  it('escapes backslash first, then ; and , and every line break', () => {
    const at = new Date('2026-12-20T10:00:00Z');
    const ics = toIcs({
      uid: 'u',
      title: 'a\\b;c,d\r\ne\rf\ng',
      start: at,
      end: at,
      roomName: 'r',
      now: at,
    });
    expect(ics).toContain('SUMMARY:a\\\\b\\;c\\,d\\ne\\nf\\ng');
  });
});
