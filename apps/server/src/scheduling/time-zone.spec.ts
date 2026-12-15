import { describe, expect, it } from 'vitest';
import {
  addDays,
  daysBetween,
  formatInZone,
  isValidTimeZone,
  localToEpoch,
  offsetMinutes,
  parseLocalDate,
} from './time-zone.js';

describe('time-zone helpers (016 T002)', () => {
  it('converts Seoul wall time to an instant and back', () => {
    const t = localToEpoch('2026-12-21', 18 * 60, 'Asia/Seoul');
    expect(t).toBe(Date.parse('2026-12-21T18:00:00+09:00'));
    expect(formatInZone(t as number, 'Asia/Seoul')).toBe('2026-12-21T18:00:00+09:00');
    expect(offsetMinutes(t as number, 'Asia/Seoul')).toBe(540);
  });

  it('uses the offset of the day around New York daylight saving changes', () => {
    expect(localToEpoch('2026-03-07', 12 * 60, 'America/New_York')).toBe(
      Date.parse('2026-03-07T12:00:00-05:00'),
    );
    expect(localToEpoch('2026-03-09', 12 * 60, 'America/New_York')).toBe(
      Date.parse('2026-03-09T12:00:00-04:00'),
    );
    expect(localToEpoch('2026-11-02', 12 * 60, 'America/New_York')).toBe(
      Date.parse('2026-11-02T12:00:00-05:00'),
    );
  });

  it('returns null for a wall time inside a daylight saving gap', () => {
    expect(localToEpoch('2026-03-08', 2 * 60 + 30, 'America/New_York')).toBeNull();
    expect(localToEpoch('2026-03-08', 3 * 60, 'America/New_York')).toBe(
      Date.parse('2026-03-08T03:00:00-04:00'),
    );
  });

  it('handles a +05:45 zone', () => {
    const t = localToEpoch('2026-12-21', 18 * 60, 'Asia/Kathmandu');
    expect(t).toBe(Date.parse('2026-12-21T18:00:00+05:45'));
    expect(formatInZone(t as number, 'Asia/Kathmandu')).toBe('2026-12-21T18:00:00+05:45');
  });

  it('formats negative offsets', () => {
    expect(formatInZone(Date.parse('2026-12-21T09:00:00Z'), 'America/New_York')).toBe(
      '2026-12-21T04:00:00-05:00',
    );
  });

  it('rejects unknown time zones and impossible dates', () => {
    expect(isValidTimeZone('Asia/Seoul')).toBe(true);
    expect(isValidTimeZone('Mars/Base')).toBe(false);
    expect(parseLocalDate('2026-02-30')).toBeNull();
    expect(parseLocalDate('2026-1-01')).toBeNull();
  });

  it('adds and counts days across months', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-12-01', -1)).toBe('2026-11-30');
    expect(daysBetween('2026-12-21', '2027-01-20')).toBe(30);
  });
});
