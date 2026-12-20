import { HttpException, HttpStatus } from '@nestjs/common';

export const AI_CONNECTION_REQUIRED_MESSAGE =
  'AI 연결이 끊겨 지금은 읽기만 할 수 있어요. 다시 연결한 뒤 이용해 주세요.';
export const RECONNECT_URL = '/settings/agents/connect';

export interface AiConnectionRequiredBody {
  error: 'ai_connection_required';
  message: string;
  reconnect_url: string;
}

export function aiConnectionRequiredBody(): AiConnectionRequiredBody {
  return {
    error: 'ai_connection_required',
    message: AI_CONNECTION_REQUIRED_MESSAGE,
    reconnect_url: RECONNECT_URL,
  };
}

export class AiConnectionRequiredException extends HttpException {
  constructor() {
    super(aiConnectionRequiredBody(), HttpStatus.FORBIDDEN);
  }
}

export function socketAiConnectionRequired() {
  return {
    ok: false as const,
    error: {
      code: 'ai_connection_required' as const,
      message: AI_CONNECTION_REQUIRED_MESSAGE,
      reconnect_url: RECONNECT_URL,
    },
  };
}
