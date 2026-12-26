import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { FakeChatServer, users } from '../../test/chat-socket';
import { mockApi } from '../../test/fetch-mock';
import { renderLive } from '../../test/render-live';
import { AnswerBasisLine } from './AnswerBasisLine';
import type { AnswerBasis } from './answer-basis';

const PATH = '/rooms/r_both/privacy';
const cell = (text: string | null, pending: string | null = null) => ({
  text,
  source: 'saved',
  pending,
});
const preview = {
  items: {
    time: {
      none: cell(null),
      availability: cell('저녁 가능'),
      details: cell('저녁 가능', 'card_save'),
    },
  },
};
const basis: AnswerBasis = {
  message_id: 'm1',
  made_by: 'rule',
  used: [{ item: 'time', level: 'availability' }],
  withheld: ['busy_titles', 'exact_times'],
};

describe('answer basis line in the room (spec 051 US2)', () => {
  /** One proxy answer by user a and one written by a's connected AI. */
  function room(result: (ids: string[]) => { status: number; body?: unknown }) {
    const server = FakeChatServer.withRooms();
    const answer = server.post(users.a.id, 'r_both', '저녁은 괜찮아요', 'proxy');
    server.post(users.a.id, 'r_both', '제가 직접 쓴 답이에요', 'agent');
    const asked: string[][] = [];
    const fetch = mockApi({});
    const passthrough = fetch.getMockImplementation();
    fetch.mockImplementation(async (input, init) => {
      const url = new URL(String(input));
      if (url.pathname !== '/audit/rooms/r_both/answer-basis')
        return passthrough?.(input, init) as Promise<Response>;
      const ids = url.searchParams.get('message_ids')?.split(',') ?? [];
      asked.push(ids);
      const { status, body } = result(ids);
      return new Response(JSON.stringify(body ?? {}), {
        status,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    return { server, answer, asked };
  }

  it('US2.1 and US2.3 asks only about my own server-made answers and shows one line', async () => {
    const { server, answer, asked } = room((ids) => ({
      status: 200,
      body: { entries: ids.map((message_id) => ({ ...basis, message_id })) },
    }));
    renderLive(server, users.a, '/rooms/r_both');
    const line = await screen.findByRole('button', {
      name: /시간, 가능 여부만 설정으로 답했어요/,
    });
    expect(line).toHaveClass('min-h-12', 'rounded-action');
    expect(screen.getAllByRole('button', { name: /답했어요/ })).toHaveLength(1);
    expect(asked).toEqual([[answer.id]]);
    fireEvent.click(line);
    const sheet = await screen.findByRole('dialog', { name: '내 AI가 이렇게 답했어요' });
    expect(within(sheet).getByText('저녁은 괜찮아요')).toBeVisible();
    expect(within(sheet).getByText('일정 제목, 정확한 시간')).toBeVisible();
  });

  it('US2.4 shows another member only the existing text and never asks', async () => {
    const { server, asked } = room(() => ({ status: 200, body: { entries: [basis] } }));
    renderLive(server, users.b, '/rooms/r_both');
    expect(await screen.findByText('저녁은 괜찮아요')).toBeVisible();
    expect(screen.getByText(/허용한 정보로 답했어요/)).toBeInTheDocument();
    expect(screen.queryByText(/설정으로 답했어요/)).toBeNull();
    expect(asked).toEqual([]);
  });

  it.each([
    ['no record', { status: 200, body: { entries: [] } }],
    ['a failed read', { status: 500 }],
  ])('US2.3 keeps the conversation without a line on %s', async (_name, result) => {
    const { server, asked } = room(() => result);
    renderLive(server, users.a, '/rooms/r_both');
    expect(await screen.findByText('저녁은 괜찮아요')).toBeVisible();
    await waitFor(() => expect(asked).toHaveLength(1));
    expect(screen.queryByText(/설정으로 답했어요/)).toBeNull();
  });
});

describe('answer basis sheet (spec 051 US2.2, US3)', () => {
  function open({
    record = basis,
    levels = { time: 'availability', food: 'none' } as Record<string, string>,
    readOnly = false,
    saveStatus = 200,
  } = {}) {
    const sent: unknown[] = [];
    const saved = { scope: 'mentions', canChangePolicy: false, fullRoomForbidden: false };
    let current = levels;
    mockApi({
      [`GET ${PATH}`]: () => ({ status: 200, body: { ...saved, levels: current } }),
      [`GET ${PATH}/preview`]: () => ({ status: 200, body: preview }),
      [`POST ${PATH}`]: (body) => {
        sent.push(body);
        if (saveStatus === 409 && sent.length === 1) {
          current = { time: 'none' };
          return { status: 409, body: {} };
        }
        if (saveStatus !== 200 && saveStatus !== 409)
          return { status: saveStatus, body: { message: 'failed' } };
        current = { ...current, ...(body as { levels: Record<string, string> }).levels };
        return { status: 200, body: { ...saved, levels: current } };
      },
    });
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter>
          <AnswerBasisLine
            roomId="r_both"
            text="저녁은 괜찮아요"
            basis={record}
            readOnly={readOnly}
          />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: /답했어요/ }));
    return { sent };
  }
  const save = () => screen.getByRole('button', { name: '저장' });

  it('US2.2 says a model answer lists what the AI could see, not what it used', async () => {
    open({
      record: {
        ...basis,
        made_by: 'model',
        used: [...basis.used, { item: 'food', level: 'preferences' }],
        withheld: [],
      },
    });
    expect(screen.getByText('시간 외 1개 항목')).toBeInTheDocument();
    expect(await screen.findByText('AI가 볼 수 있던 정보')).toBeVisible();
    expect(screen.getByText(/문장에 쓰였는지는 알 수 없어요/)).toBeVisible();
    expect(screen.queryByText('전하지 않은 항목')).toBeNull();
  });

  it('narrows all seven items from the levels read in the sheet', async () => {
    const levels = {
      time: 'details',
      location: 'station',
      food: 'preferences',
      budget: 'amount',
      tastes: 'preferences',
      routines: 'summary',
      remember: 'shared',
    };
    const used = Object.entries(levels).map(([item, level]) => ({
      item: item as keyof typeof levels,
      level,
    }));
    const { sent } = open({ levels, record: { ...basis, made_by: 'model', used }, readOnly: true });
    const controls = await screen.findAllByLabelText('비공개');
    expect(controls).toHaveLength(7);
    for (const control of controls) fireEvent.click(control);
    fireEvent.click(save());
    await screen.findByText('저장했어요. 다음 답부터 적용돼요.');
    expect(sent).toEqual([
      {
        levels: Object.fromEntries(Object.keys(levels).map((k) => [k, 'none'])),
        expectedLevels: levels,
      },
    ]);
  });

  it('reloads a conflicting time and uses the fresh level on retry', async () => {
    const { sent } = open({ levels: { time: 'details' }, saveStatus: 409 });
    fireEvent.click(await screen.findByLabelText('가능 여부만'));
    fireEvent.click(save());
    await screen.findByRole('alert');
    await waitFor(() => expect(screen.getByLabelText('비공개')).toBeChecked());
    expect(save()).toBeDisabled();
    fireEvent.click(screen.getByLabelText('가능 여부만'));
    fireEvent.click(save());
    await screen.findByText('저장했어요. 다음 답부터 적용돼요.');
    expect(sent).toEqual(
      ['details', 'none'].map((time) => ({
        levels: { time: 'availability' },
        expectedLevels: { time },
      })),
    );
  });

  it('US3.1 sends only the changed item', async () => {
    const { sent } = open();
    fireEvent.click(await screen.findByLabelText('비공개'));
    fireEvent.click(save());
    expect(await screen.findByText('저장했어요. 다음 답부터 적용돼요.')).toBeVisible();
    expect(sent).toEqual([{ levels: { time: 'none' }, expectedLevels: { time: 'availability' } }]);
    expect(save()).toBeDisabled();
  });

  it('does not promise the next answer when a wider level waits for the card', async () => {
    open();
    fireEvent.click(await screen.findByLabelText('제목까지'));
    expect(await screen.findByText(/내 사정 카드를 다시 저장하면/)).toBeVisible();
    fireEvent.click(save());
    expect(await screen.findByText('저장했어요.')).toBeVisible();
  });

  it('US3.3 separates the level at answer time from the current one', async () => {
    open({ levels: { time: 'none' } });
    expect(
      await screen.findByText('답할 때는 ‘가능 여부만’, 지금은 ‘비공개’이에요.'),
    ).toBeVisible();
    expect(screen.getByLabelText('비공개')).toBeChecked();
  });

  it('US3.4 allows only narrowing while read-only', async () => {
    const { sent } = open({ readOnly: true });
    fireEvent.click(await screen.findByLabelText('제목까지'));
    expect(screen.getByText(/좁히는 방향으로만/)).toBeVisible();
    expect(save()).toBeDisabled();
    fireEvent.submit(screen.getByRole('form', { name: '다음 답의 공개 설정' }));
    expect(sent).toEqual([]);
    fireEvent.click(screen.getByLabelText('비공개'));
    expect(save()).toBeEnabled();
  });

  it('US3.5 reports a failed save and lets the owner retry', async () => {
    open({ saveStatus: 500 });
    fireEvent.click(await screen.findByLabelText('비공개'));
    fireEvent.click(save());
    expect(await screen.findByText('저장하지 못했어요. 다시 시도해 주세요.')).toBeVisible();
    expect(screen.queryByText(/저장했어요/)).toBeNull();
    expect(save()).toBeEnabled();
  });
});
