import { describe, expect, it } from 'vitest';
import { createApprovalSummary } from './scheduling.service.js';

const form = {
  room_id: 'room',
  title: 'QA 송년 모임',
  date_from: '2026-12-26',
  date_to: '2026-12-27',
  duration_minutes: 120,
  window: { start: '12:00', end: '22:00' },
  time_zone: 'Asia/Seoul',
  asked_by_user: true,
};

describe('poll creation approval summary (spec 054, N5)', () => {
  it('reads dates and the time zone in words', () => {
    expect(createApprovalSummary(form)).toBe(
      '약속 투표 만들기: QA 송년 모임 (12월 26일 (토)~12월 27일 (일), 12:00~22:00, 120분, 한국 시간)',
    );
  });

  it('shows one day once and keeps another time zone visible', () => {
    expect(
      createApprovalSummary(
        { ...form, date_to: '2026-12-26', window: undefined, time_zone: 'America/New_York' },
        true,
      ),
    ).toBe(
      '약속 투표 만들기: QA 송년 모임 (12월 26일 (토), 120분, 시간대 America/New_York)\n다른 구성원의 메시지를 보고 AI가 제안했어요.',
    );
  });
});
