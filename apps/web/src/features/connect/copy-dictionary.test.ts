import { JOIN_MESSAGES, JOIN_SERVICES, joinSentence } from '@dadeul/room-protocol';
import { describe, expect, it } from 'vitest';

/** Developer words that must never appear in user-facing copy (spec 035 FR-006, SC-008). */
const DEV_WORDS = [
  'MCP',
  'OAuth',
  'API',
  '토큰',
  '엔드포인트',
  'URL',
  '커넥터',
  'POST',
  'JSON',
  'HTTP',
  '서버',
  '인증',
  '대리인',
];

function visibleText(text: string): string {
  return text
    .replace(/https?:\/\/\S+/g, '')
    .replace(/‘[^’]*’/g, '')
    .replace(/[0-9]+자리/g, '');
}

describe('spec 035 user copy dictionary', () => {
  it('has no developer words, 대리인 or emoji in the copy table', () => {
    for (const message of Object.values(JOIN_MESSAGES)) {
      const plain = visibleText(message);
      for (const word of DEV_WORDS) expect(plain, `${word} in ${message}`).not.toContain(word);
      expect(message).not.toMatch(/[\u{1F300}-\u{1FAFF}\u2600-\u27BF]/u);
    }
    const sentence = visibleText(joinSentence('https://dadeul.app/join?token=abc'));
    for (const word of DEV_WORDS) expect(sentence, word).not.toContain(word);
  });

  it('locks the exact sentences from the spec table', () => {
    expect(JOIN_MESSAGES.header).toBe('새 AI 비서 연결');
    expect([JOIN_MESSAGES.step_copy, JOIN_MESSAGES.step_paste, JOIN_MESSAGES.step_approve]).toEqual(
      [
        '연결 문장을 만들어 복사해요',
        '쓰고 있는 AI 비서 채팅창에 붙여 넣어요',
        '비서가 알려 준 4자리 숫자가 같으면 승인해요',
      ],
    );
    expect(JOIN_MESSAGES.pre_copy_warning).toBe(
      '내 AI 대화에만 붙여 넣으세요. 채팅 기록과 방문 기록에 링크가 남을 수 있어요. 주소가 dadeul.app으로 시작하는지 확인해 주세요.',
    );
    expect(JOIN_MESSAGES.summary_link_warning).toBe(
      '이 링크를 가진 사람은 5분 동안 선택한 내용을 볼 수 있어요.',
    );
    expect(JOIN_MESSAGES.link_fallback).toBe(
      '링크를 열 수 없는 비서라면 링크를 열 수 있는 다른 AI에 붙여 넣거나, 비서 없이 대화에 참여해도 돼요.',
    );
    expect(JOIN_MESSAGES.approval_pending).toBe(
      '아직 승인되지 않았어요. 두 숫자가 같을 때만 다들에서 ‘내 AI 맞아요’를 눌러 주세요.',
    );
  });

  it('lists the six launch services as neutral name chips', () => {
    expect(JOIN_SERVICES.filter((s) => s.id !== 'other').map((s) => s.name)).toEqual([
      '피클',
      '키링',
      '닷츠',
      '뮤즈',
      '듀엣',
      '스파크',
    ]);
  });
});
