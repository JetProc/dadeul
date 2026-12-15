import type { CurrentUser, Message, Room } from './types';

/** Made-up people and rooms that follow the mockup v4 story. No real data. */
export const mockCurrentUser: CurrentUser = { id: 'u_minji', name: '민지' };

const classmates: Room = {
  id: 'r_classmates',
  name: '대학 동기',
  members: [
    { id: 'u_minji', name: '민지', tone: 1, service: 'duet' },
    { id: 'u_junho', name: '준호', tone: 2, service: 'dots' },
    { id: 'u_seoyeon', name: '서연', tone: 3, service: 'dots' },
    { id: 'u_haeun', name: '하은', tone: 4, service: 'duet' },
  ],
  status: '약속 잡기 진행 중',
  suggestion: '약속 잡기를 시작할까요?',
};

const club: Room = {
  id: 'r_club',
  name: '등산 모임',
  members: [
    { id: 'u_minji', name: '민지', tone: 1, service: 'duet' },
    { id: 'u_dohyun', name: '도현', tone: 2, service: 'dots' },
    { id: 'u_yuna', name: '유나', tone: 3, service: 'duet' },
  ],
  status: '약속 확정됨',
};

export function createMockRooms(): Room[] {
  return [structuredClone(classmates), structuredClone(club)];
}

export function createMockMessages(): Record<string, Message[]> {
  return {
    r_classmates: [
      { kind: 'system', id: 'm1', text: '12월 15일 월요일', sentAt: '2026-12-15T19:00:00+09:00' },
      {
        kind: 'text',
        id: 'm2',
        senderId: 'u_junho',
        text: '연말에 한 번 보자',
        sentAt: '2026-12-15T19:01:00+09:00',
      },
      {
        kind: 'text',
        id: 'm3',
        senderId: 'u_seoyeon',
        text: '다음 주 어때? 난 아무 때나',
        sentAt: '2026-12-15T19:02:00+09:00',
      },
      {
        kind: 'text',
        id: 'm4',
        senderId: 'u_haeun',
        text: '나 다음 주 회사 일정을 아직 몰라',
        sentAt: '2026-12-15T19:03:00+09:00',
      },
      {
        kind: 'text',
        id: 'm5',
        senderId: 'u_minji',
        text: '@다들 다음 주 저녁 2시간 가능한 때 찾아 줘',
        sentAt: '2026-12-15T19:04:00+09:00',
      },
      {
        kind: 'agent',
        id: 'm6',
        senderId: 'u_junho',
        service: 'dots',
        answeredBy: 'agent',
        text: '준호는 금요일이 어려워요. 화요일과 토요일 저녁은 가능해요.',
        chips: [
          { variant: 'fact', label: '준호 캘린더 기준' },
          { variant: 'guard', label: '일정 이름 비공개' },
        ],
        sentAt: '2026-12-15T19:05:00+09:00',
      },
      {
        kind: 'agent',
        id: 'm7',
        senderId: 'u_haeun',
        service: 'duet',
        answeredBy: 'proxy',
        text: '하은은 토요일 6시 이후 가능해요.',
        chips: [
          { variant: 'fact', label: '하은 캘린더 기준' },
          { variant: 'mute', label: '즉시 응답' },
        ],
        pendingNote: '회사 일정은 Duet이 다음 확인 때 다시 볼게요',
        sentAt: '2026-12-15T19:05:30+09:00',
      },
      {
        kind: 'candidates',
        id: 'm8',
        title: '다음 주 저녁 후보',
        caption: 'AI 4개가 확인',
        options: [
          {
            id: 'o1',
            label: '토 12/26 오후 6시',
            actionLabel: '토요일 오후 6시로 정하기',
            availableMemberIds: ['u_minji', 'u_junho', 'u_seoyeon', 'u_haeun'],
          },
          {
            id: 'o2',
            label: '화 12/22 오후 7시',
            availableMemberIds: ['u_minji', 'u_junho', 'u_seoyeon'],
          },
          {
            id: 'o3',
            label: '금 12/25 오후 7시',
            availableMemberIds: ['u_minji', 'u_seoyeon', 'u_haeun'],
          },
        ],
        sentAt: '2026-12-15T19:06:00+09:00',
      },
    ],
    r_club: [
      {
        kind: 'confirmation',
        id: 'c1',
        when: '12월 20일 (일) 오전 9시',
        place: '도봉산역 1번 출구',
        stats: [
          { value: '2', label: '보낸 메시지' },
          { value: '7', label: 'AI가 확인한 일정' },
          { value: '3/3', label: '캘린더 등록' },
        ],
        sentAt: '2026-12-14T21:00:00+09:00',
      },
      {
        kind: 'text',
        id: 'c2',
        senderId: 'u_dohyun',
        text: '물 챙겨 와',
        sentAt: '2026-12-14T21:10:00+09:00',
      },
    ],
  };
}
