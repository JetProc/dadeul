import { JOIN_MESSAGES } from '@dadeul/room-protocol';
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { mockApi } from '../test/fetch-mock';
import { renderAt } from '../test/render';
import { renderAt as renderChatAt } from '../test/render-chat';

const BANNED = [
  '대리인',
  '미인증',
  '확인 안 됨',
  '약속 시간 조율',
  'MCP',
  'OAuth',
  'API',
  '토큰',
  'JSON',
  'URL',
  '나의 AI',
];
const EMOJI = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;

function expectCleanCopy() {
  const text = document.body.textContent ?? '';
  for (const word of BANNED) expect(text, word).not.toContain(word);
  expect(text).not.toMatch(EMOJI);
}

describe('screen copy rules across the seven screens (spec 034 FR-008)', () => {
  it('keeps the chat list and room free of banned words and emoji', async () => {
    renderChatAt('/');
    await screen.findByRole('link', { name: /대학 동기/ });
    expectCleanCopy();
  });

  it('keeps the mention sheet and its candidates clean', async () => {
    renderChatAt('/rooms/r_classmates');
    await screen.findByRole('heading', { name: '대학 동기' });
    const proto = HTMLDialogElement.prototype;
    const modal = proto.showModal,
      close = proto.close;
    proto.showModal = function () {
      this.open = true;
    };
    proto.close = function () {
      this.open = false;
    };
    try {
      fireEvent.click(screen.getByRole('button', { name: '멘션' }));
      const dialog = await screen.findByRole('dialog', { name: '멘션' });
      expect(
        within(dialog).getByRole('button', { name: '@모두 · 이 방의 AI에게 묻기' }),
      ).toBeVisible();
      expect(within(dialog).getByRole('button', { name: '준호' })).toBeVisible();
      expect(within(dialog).getByText('AI 0/3 선택')).toBeVisible();
      expectCleanCopy();
      fireEvent.click(within(dialog).getByRole('button', { name: '닫기' }));
    } finally {
      proto.showModal = modal;
      proto.close = close;
    }
  });

  it('keeps account, privacy and agent screens clean', async () => {
    mockApi({
      'GET /auth/me': () => ({
        status: 200,
        body: { id: 'u1', displayName: '민지', email: null },
      }),
      'GET /auth/public-options': () => ({
        status: 200,
        body: { providers: ['kakao'], migration: false },
      }),
      'GET /agent-connections': () => ({ status: 200, body: [] }),
    });
    renderAt('/settings/account');
    await screen.findByText('민지');
    expectCleanCopy();
    cleanup();

    mockApi({
      'GET /auth/me': () => ({
        status: 200,
        body: { id: 'u1', displayName: '민지', email: null },
      }),
      'GET /auth/public-options': () => ({
        status: 200,
        body: { providers: ['kakao'], migration: false },
      }),
      'GET /rooms/r1/privacy': () => ({
        status: 200,
        body: {
          scope: 'schedule_signals',
          levels: { time: 'availability', location: 'station', food: 'none', budget: 'none' },
          canChangePolicy: true,
          fullRoomForbidden: false,
        },
      }),
    });
    renderAt('/rooms/r1/privacy');
    await screen.findByText('비공개 정보는 AI에 전달되지 않아요');
    expectCleanCopy();
    cleanup();

    mockApi({
      'GET /auth/me': () => ({
        status: 200,
        body: { id: 'u1', displayName: '민지', email: null },
      }),
      'GET /auth/public-options': () => ({
        status: 200,
        body: { providers: ['kakao'], migration: false },
      }),
      'GET /agent-connections': () => ({ status: 200, body: [] }),
      'GET /pair/options': () => ({
        status: 200,
        body: {
          assistants: [{ id: 'claude', name: 'Claude' }],
          mcp_url: 'https://dadeul.app/mcp',
          connect_url: 'https://dadeul.app/connect.md',
        },
      }),
      'GET /pair/links/current': () => ({ status: 200, body: null }),
      'GET /rooms': () => ({ status: 200, body: [{ id: 'r1', name: '가족 모임' }] }),
    });
    renderAt('/settings/agents/connect');
    await screen.findByRole('heading', { name: JOIN_MESSAGES.header });
    expectCleanCopy();
  });
});
