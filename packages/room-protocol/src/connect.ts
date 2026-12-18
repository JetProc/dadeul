import { withKoreanParticle } from './korean-particle.js';

/**
 * Connecting an AI assistant in one step (spec 023). Shared by the server, its install document
 * and the web "내 AI 연결" screen so every place says the same thing.
 */

/** Assistant choices on the screen, as provider ids (FR-001). */
export const AssistantChoice = {
  Claude: 'claude',
  ChatGPT: 'chatgpt',
  Pickle: 'pickle',
  Other: 'other',
} as const;
export type AssistantChoice = (typeof AssistantChoice)[keyof typeof AssistantChoice];

/** Choices that connect by copying a sentence with a one-time code (FR-003, FR-004). */
export const PAIRING_PROVIDERS = ['chatgpt', 'pickle', 'other'] as const;
export type PairingProvider = (typeof PAIRING_PROVIDERS)[number];

/** Why a connection step failed (FR-005). Codes stay on the server, the screen and the document. */
export type ConnectFailure =
  | 'code_invalid'
  | 'rate_limited'
  | 'connection_stale'
  | 'other_assistant_connected'
  | 'unsupported_assistant'
  | 'unknown';

/**
 * One sentence per failure telling the person what to do (FR-005). No developer words or error
 * codes. `{assistant}` includes the connected assistant’s display name and particle.
 */
export const CONNECT_FAILURE_MESSAGES: Record<ConnectFailure, string> = {
  code_invalid: '연결 문장이 만료됐어요. 다들에서 ‘연결 문장 복사’를 다시 눌러 주세요.',
  rate_limited: '잠시 뒤 다들에서 연결 문장을 새로 복사해 붙여 넣어 주세요.',
  connection_stale: '연결이 오래됐어요. 다들의 ‘내 AI 연결’에서 연결을 지우고 다시 추가해 주세요.',
  other_assistant_connected:
    '이미 {assistant} 연결되어 있어요. 현재 연결을 확인하고 다시 시도해 주세요.',
  unsupported_assistant: '이 비서는 아직 다들에 바로 연결할 수 없어요. 다른 비서를 골라 주세요.',
  unknown: '잠시 뒤 다시 시도해 주세요. 계속되면 연결을 지우고 다시 추가해 주세요.',
};

export function connectFailureMessage(failure: ConnectFailure, assistant = ''): string {
  return CONNECT_FAILURE_MESSAGES[failure].replace('{assistant}', () =>
    withKoreanParticle(assistant || '다른 비서', '이/가'),
  );
}

/** Warning shown with the code and in the install document (spec 023 edge cases). */
export const CONNECT_SECRET_WARNING = '이 문장은 비밀번호처럼 다루세요. 5분 안에 한 번만 쓰입니다.';

/** FR-022: assistants may keep what they were given. */
export const CONNECT_MEMORY_WARNING =
  '비서가 대화 기록이나 기억에 연결 정보를 저장할 수 있어요. 의심되면 연결을 해제하세요.';

/**
 * The sentence the person pastes into their assistant (US2.1, FR-004, FR-021). Fixed words with
 * only the install document link and the code filled in: never room content or user input.
 */
export function connectSentence(connectUrl: string, code: string): string {
  return `다들(dadeul.app)에 연결해 줘. ${connectUrl} 의 절차를 따르고 연결 코드는 \`${code}\` 야. 이 코드는 5분 동안 한 번만 쓸 수 있어.`;
}

/** Link-based connection (spec 035). The link is public-friendly but one-time. */
export const LINK_MESSAGES = {
  link_invalid: '이 링크는 더 쓸 수 없어요. 새 문장을 만들어 주세요.',
  rate_limited: '잠시 뒤 다시 시도해 주세요.',
  approval_pending: '아직 승인되지 않았어요. 다들에서 ‘내 AI 맞아요’를 눌러 주세요.',
  copy_failed: '문장을 길게 눌러 복사해 주세요.',
  mismatch: '거절하고 새 문장을 만들어 주세요.',
  existing_warning: '연결하면 지금 비서는 연결이 끊겨요',
  link_not_open: '링크가 열리지 않나요?',
  unsupported: '이 비서는 아직 연결할 수 없어요. 그냥 대화에 참여해도 돼요.',
  only_my_ai_chat: '내 AI 대화에만 붙여 넣으세요. 대화 기록에 링크가 남을 수 있어요.',
} as const;

/** What a link-connected assistant may actually do (spec 035 FR-002). No developer terms. */
export const LINK_CAPABILITIES =
  '허용한 대화를 읽고, 내 정보를 정리하고, 내 이름으로 답을 보낼 수 있어요.';

/** The fixed sentence copied to the person's own AI chat (spec 035 FR-001). */
export function linkSentence(link: string): string {
  return `이 링크를 열고 다들에 내 비서로 들어와 줘. ${link}`;
}

/**
 * The confirmation sentence shown both by the assistant and in the dadeul app (spec 035
 * FR-002). The phrase is a shared random comparison phrase, never proof of provider identity.
 */
export function linkConfirmation(
  providerName: string,
  phrase: string,
  capabilities = LINK_CAPABILITIES,
  providerVerified = false,
): string {
  const caution = providerVerified ? '' : ' · 비서 종류는 직접 확인해 주세요.';
  return `${providerName} 연결 요청${caution} 두 곳에 ${withKoreanParticle(`‘${phrase}’`, '이/가')} 보이나요? ${capabilities}`;
}

export const CLAUDE_PLUGINS_URL = 'https://claude.ai/plugins';

export function replacementQuestion(current: string, next: string): string {
  return `지금 연결된 ${withKoreanParticle(current, '을/를')} 끊고 ${withKoreanParticle(next, '으로/로')} 바꿀까요?`;
}
