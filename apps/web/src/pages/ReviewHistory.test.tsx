import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderAt } from '../test/render';
import { auditOf, heldOf, reviewServer } from '../test/review-server';

const PATH = '/settings/agents/review';
const rows = async () =>
  within(await screen.findByRole('list', { name: '지난 기록' }))
    .getAllByRole('listitem')
    .filter((li) => within(li).queryByRole('button', { name: '지우기' }));
const pickSource = (value: string) =>
  fireEvent.change(screen.getByRole('combobox', { name: '볼 기록' }), { target: { value } });
const confirmDelete = async () => {
  const dialog = await screen.findByRole('alertdialog');
  fireEvent.click(within(dialog).getByRole('button', { name: '지우기' }));
};

describe('AI records (spec 052 US3)', () => {
  it('US3.1 shows what happened, who answered, and the messages it saw', async () => {
    reviewServer({
      audit: {
        r1: [
          auditOf({
            messages: [
              { id: 'm1', deleted: false, text: '준비물 뭐였지?' },
              { id: 'm2', deleted: true },
            ],
          }),
          auditOf({
            id: 'e2',
            kind: 'post',
            answerer: 'proxy',
            messages: [{ id: 'm3', deleted: false, text: '물이요' }],
          }),
        ],
        r2: [auditOf({ id: 'e3', room_id: 'r2', kind: 'vote' })],
      },
    });
    renderAt(PATH);
    const [read, post] = await rows();
    expect(read).toHaveTextContent('대화 2개를 봤어요');
    expect(read).toHaveTextContent('연결한 AI');
    expect(read?.querySelector('time')).toHaveAttribute('datetime', '2026-12-20T03:00:00.000Z');
    expect(within(read as HTMLElement).getByText('준비물 뭐였지?')).not.toBeVisible();
    fireEvent.click(within(read as HTMLElement).getByText('메시지 보기'));
    expect(within(read as HTMLElement).getByText('지워진 메시지예요')).toBeInTheDocument();
    // An open list says how to close it, and messages wrap between words, not inside one.
    expect(await within(read as HTMLElement).findByText('메시지 접기')).toBeInTheDocument();
    expect(within(read as HTMLElement).getByText('준비물 뭐였지?')).toHaveClass('break-keep');
    fireEvent.click(within(read as HTMLElement).getByText('메시지 접기'));
    expect(await within(read as HTMLElement).findByText('메시지 보기')).toBeInTheDocument();
    expect(post).toHaveTextContent('바로 답변');
    pickSource('room:r2');
    expect(await screen.findByText('나 대신 투표했어요')).toBeVisible();
    expect(screen.queryByText('대화 2개를 봤어요')).toBeNull();
  });

  it('US3.2 shows only the given labels and no raw or unknown codes', async () => {
    reviewServer({
      audit: {
        r1: [
          auditOf({
            kind: 'held',
            findings: [{ kind: 'disclosure', label: '금액 비공개' }],
          }),
          auditOf({ id: 'e2', kind: 'denied', action: 'post', rule: 'rate_limit' }),
          auditOf({ id: 'e3', kind: 'denied', action: 'new_action', rule: 'constructor' }),
          auditOf({ id: 'e4', kind: 'future_kind', stage: 'secret_stage' }),
        ],
      },
    });
    renderAt(PATH);
    const [held, denied, unknownRule, unknownKind] = await rows();
    expect(held).toHaveTextContent('금액 비공개');
    expect(denied).toHaveTextContent('글을 보내려 했지만 막았어요');
    expect(denied).toHaveTextContent('짧은 시간에 많이 말했어요');
    expect(unknownRule).toHaveTextContent('AI의 요청을 막았어요');
    expect(unknownKind).toHaveTextContent('AI 활동이 있었어요');
    expect(document.body.textContent).not.toMatch(
      /rate_limit|new_action|constructor|future_kind|secret_stage|native code/,
    );
  });

  it('054 FR-011 says when the AI made or proposed a scheduling request', async () => {
    reviewServer({
      audit: {
        r1: [
          auditOf({ kind: 'request_create', stage: 'created' }),
          auditOf({ id: 'e2', kind: 'request_create', stage: 'asked' }),
        ],
      },
    });
    renderAt(PATH);
    const [created, asked] = await rows();
    expect(created).toHaveTextContent('방에 약속 요청을 만들었어요');
    expect(asked).toHaveTextContent('약속 투표를 만들어도 되는지 물어봤어요');
  });

  it('041 US7.8 names what my AI read about me and how many memories, without values', async () => {
    reviewServer({
      audit: {
        r1: [
          auditOf({
            own_context: [
              { item: 'food', level: 'preferences' },
              { item: 'time', level: 'availability' },
              { item: 'future_item', level: 'secret_level' },
            ],
            memory_count: 2,
          }),
          auditOf({ id: 'e2', own_context: [], memory_count: 0 }),
          auditOf({ id: 'e3' }),
        ],
      },
    });
    renderAt(PATH);
    const [read, empty, room] = await rows();
    expect(read).toHaveTextContent('AI가 이 방에 공개한 내 사정을 읽었어요');
    expect(read).toHaveTextContent(
      '음식 취향: 좋아하거나 피하는 음식, 시간: 가능 여부만, 공유한 기억 2개',
    );
    expect(document.body.textContent).not.toMatch(/future_item|secret_level|메시지 보기/);
    expect(empty).toHaveTextContent('읽은 내용은 없어요');
    // Reading the room itself keeps its own words.
    expect(room).toHaveTextContent('방을 확인했어요. 본 대화는 없어요');
  });

  it('US3.2 does not claim a deleted message for a refusal that may have no question', async () => {
    const gone = [{ id: 'x', deleted: true as const }];
    reviewServer({
      audit: {
        r1: [
          auditOf({ kind: 'denied', action: 'guard', rule: 'ai_guard', messages: gone }),
          auditOf({ id: 'e2', messages: gone }),
        ],
      },
    });
    renderAt(PATH);
    const [refused, read] = await rows();
    expect(refused).toHaveTextContent('메시지가 지워졌거나 원래 질문이 없어요');
    expect(refused).not.toHaveTextContent('지워진 메시지예요');
    expect(read).toHaveTextContent('지워진 메시지예요');
  });

  it('tells each delete button apart by the record it deletes (N9)', async () => {
    reviewServer({ audit: { r1: [auditOf(), auditOf({ id: 'e2', kind: 'vote' })] } });
    renderAt(PATH);
    const list = await rows();
    expect(list).toHaveLength(2);
    const descriptions = list.map((row) => {
      const button = within(row).getByRole('button', { name: '지우기' });
      const id = button.getAttribute('aria-describedby');
      const target = id ? document.getElementById(id) : null;
      expect(target && row.contains(target)).toBe(true);
      expect(button).toHaveAccessibleDescription(/\S/);
      return target?.textContent ?? '';
    });
    expect(new Set(descriptions).size).toBe(2);
  });

  it('US3.3 deletes one entry after confirming, and nothing when cancelled', async () => {
    const { writes } = reviewServer(
      { audit: { r1: [auditOf(), auditOf({ id: 'e2', kind: 'vote' })] } },
      { 'DELETE /audit/entries/e1': () => ({ status: 204 }) },
    );
    renderAt(PATH);
    const [first] = await rows();
    fireEvent.click(within(first as HTMLElement).getByRole('button', { name: '지우기' }));
    fireEvent.click(await screen.findByRole('button', { name: '취소' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(writes()).toEqual([]);
    fireEvent.click(within(first as HTMLElement).getByRole('button', { name: '지우기' }));
    await confirmDelete();
    expect(await screen.findByText('기록을 지웠어요.')).toBeVisible();
    expect(await rows()).toHaveLength(1);
    expect(writes()).toEqual(['DELETE /audit/entries/e1']);
  });

  it('US3.3 deletes one room only, and keeps the list when deleting fails', async () => {
    let fail = true;
    const { state, writes } = reviewServer(
      {
        audit: {
          r1: [auditOf()],
          r2: [auditOf({ id: 'e2', room_id: 'r2', kind: 'vote' })],
        },
      },
      {
        'DELETE /audit/rooms/r1/entries': () => {
          if (fail) return { status: 500 };
          state.audit.r1 = [];
          return { status: 204 };
        },
      },
    );
    renderAt(PATH);
    await rows();
    fireEvent.click(screen.getByRole('button', { name: '이 방 기록 모두 지우기' }));
    expect(await screen.findByRole('alertdialog')).toHaveTextContent(
      "'가족 모임' 기록을 모두 지울까요?",
    );
    await confirmDelete();
    expect(await screen.findByText(/기록을 지우지 못했어요/)).toBeVisible();
    expect(await rows()).toHaveLength(1);
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: '이 방 기록 모두 지우기' }));
    await confirmDelete();
    expect(await screen.findByText('이 방에 남은 기록이 없어요.')).toBeVisible();
    pickSource('room:r2');
    expect(await screen.findByText('나 대신 투표했어요')).toBeVisible();
    expect(new Set(writes())).toEqual(new Set(['DELETE /audit/rooms/r1/entries']));
  });

  it('US3.4 warns that deleting a hold record rejects the hold, then drops it above', async () => {
    const { state } = reviewServer(
      { held: { r1: [heldOf()] }, audit: { r1: [auditOf({ kind: 'held' })] } },
      {
        'DELETE /audit/entries/e1': () => {
          state.held.r1 = [];
          return { status: 204 };
        },
      },
    );
    renderAt(PATH);
    await screen.findByRole('article', { name: '보류된 메시지' });
    const [row] = await rows();
    fireEvent.click(within(row as HTMLElement).getByRole('button', { name: '지우기' }));
    expect(await screen.findByRole('alertdialog')).toHaveTextContent(
      '아직 확인을 기다리는 메시지라면 함께 거절돼요',
    );
    await confirmDelete();
    await waitFor(() => expect(screen.queryByRole('article')).toBeNull());
  });

  it('US3.5 shows and deletes AI connection records', async () => {
    const { writes } = reviewServer(
      {
        connection: [
          { id: 'c1', kind: 'link_approved', createdAt: '2026-12-20T03:00:00.000Z', room_id: 'r1' },
          { id: 'c2', kind: 'future_event', createdAt: '2026-12-19T03:00:00.000Z' },
        ],
      },
      {
        'DELETE /audit/connection-entries/c1': () => ({ status: 204 }),
        'DELETE /audit/connection-entries': () => ({ status: 204 }),
      },
    );
    renderAt(PATH);
    await screen.findByText('이 방에 남은 기록이 없어요.');
    pickSource('connection');
    const [approved, unknown] = await rows();
    expect(approved).toHaveTextContent('연결 요청을 승인했어요');
    expect(approved).toHaveTextContent('가족 모임');
    expect(unknown).toHaveTextContent('AI 연결에 변화가 있었어요');
    expect(unknown).not.toHaveTextContent('future_event');
    fireEvent.click(within(approved as HTMLElement).getByRole('button', { name: '지우기' }));
    await confirmDelete();
    await screen.findByText('기록을 지웠어요.');
    fireEvent.click(screen.getByRole('button', { name: 'AI 연결 기록 모두 지우기' }));
    await confirmDelete();
    expect(await screen.findByText('AI 연결에 남은 기록이 없어요.')).toBeVisible();
    expect(writes()).toEqual([
      'DELETE /audit/connection-entries/c1',
      'DELETE /audit/connection-entries',
    ]);
  });

  it('FR-005 starts with 20 entries and shows more on request', async () => {
    reviewServer({
      audit: { r1: Array.from({ length: 25 }, (_, i) => auditOf({ id: `e${i}` })) },
    });
    renderAt(PATH);
    expect(await rows()).toHaveLength(20);
    fireEvent.click(screen.getByRole('button', { name: '기록 더 보기' }));
    expect(await rows()).toHaveLength(25);
    expect(screen.queryByRole('button', { name: '기록 더 보기' })).toBeNull();
  });
});
