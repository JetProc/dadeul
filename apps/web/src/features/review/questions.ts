import type { AiInbox, AiInboxItem } from '@dadeul/room-protocol';

const clock = new Intl.DateTimeFormat('ko-KR', { hour: 'numeric', minute: '2-digit' });

/** "오후 3:05", or "어제 오후 3:05": the list reaches back 24 hours. */
function timeOf(iso: string, now: Date): string {
  const at = new Date(iso);
  return `${at.toDateString() === now.toDateString() ? '' : '어제 '}${clock.format(at)}`;
}

export const askedText = (item: AiInboxItem, now = new Date()) =>
  `${timeOf(item.sent_at, now)}에 ${item.kind === 'mention' ? '나를 불렀어요' : '모두에게 물었어요'}`;

/** The state in words, only from what the server knows (FR-007). Never says an AI read it. */
export function stateText(item: AiInboxItem): { label: string; guide?: string } {
  switch (item.state) {
    case 'answered':
      return { label: '답변 게시됨', guide: '답이 방에 올라갔어요.' };
    case 'needs_review':
      return { label: '내 확인 필요', guide: '답을 보내기 전에 확인해 주세요.' };
    case 'waiting_proxy':
      return { label: '결과 확인 중', guide: '다들의 바로 답변을 기다리고 있어요.' };
    case 'handed_off':
      return { label: '결과 확인 중', guide: '맡기기를 눌렀어요. 아직 올라온 답이 없어요.' };
    case 'available':
      return {
        label: '맡길 수 있음',
        ...(item.kind === 'mention_all'
          ? { guide: `${clock.format(new Date(item.expires_at))}까지 맡길 수 있어요.` }
          : {}),
      };
  }
}

/** Tells apart the same button on several questions. */
export function questionName(item: AiInboxItem): string {
  const text = item.text.replace(/\s+/g, ' ').trim();
  return `${item.room_name}, ${text.length > 40 ? `${text.slice(0, 40)}…` : text}`;
}

/** The place of a question that left the list. Holds no text or room name (US3.1). */
export interface EndedQuestion {
  id: string;
  expiresAt: string;
  text: string;
}

export interface QuestionsView {
  data: AiInbox | undefined;
  ended: EndedQuestion[];
  /**
   * `seq` lets the same words be announced again. `about` holds the questions whose room the text
   * names: it must not outlive any of them (US3.1).
   */
  message: { seq: number; text: string; shown: boolean; about: string[] };
}

export const emptyView: QuestionsView = {
  data: undefined,
  ended: [],
  message: { seq: 0, text: '', shown: false, about: [] },
};

export const say = (
  view: QuestionsView,
  text: string,
  shown = false,
  about: string[] = [],
): QuestionsView => ({
  ...view,
  message: { seq: view.message.seq + 1, text, shown, about },
});

const LEFT = '목록에서 빠졌어요.';

function endedText(item: AiInboxItem, now: number): string {
  // The list is read just after a deadline, so allow for a slightly slow clock.
  if (Date.parse(item.expires_at) > now + 1_000)
    // A mention may also have been dismissed on another device, and the room can still hand it
    // over. The server does not say which, so neither does this.
    return item.kind === 'mention_all' ? '더는 맡길 수 없어요.' : LEFT;
  return item.kind === 'mention_all' ? '답할 시간이 지났어요.' : '하루가 지나 목록에서 뺐어요.';
}

/**
 * Compare a fresh list with the one on screen: which questions ended, and what to announce once.
 * `here` holds the questions this screen removed or handed over, which it already spoke about.
 */
export function nextView(
  view: QuestionsView,
  data: AiInbox,
  here: { dismissed: ReadonlySet<string>; pressed: ReadonlySet<string> },
  now = Date.now(),
): QuestionsView {
  if (view.data === data) return view;
  const items = new Map(data.items.map((item) => [item.message_id, item]));
  const gone = (view.data?.items ?? []).filter(
    (old) =>
      !items.has(old.message_id) &&
      old.state !== 'answered' &&
      !here.dismissed.has(old.message_id) &&
      // Newer questions can push an open one past the newest 100; it did not end.
      !(data.has_more && old.kind === 'mention' && Date.parse(old.expires_at) > now + 1_000),
  );
  const ended = gone.map((old) => ({
    id: old.message_id,
    expiresAt: old.expires_at,
    text: endedText(old, now),
  }));
  const spoken = new Set(
    ended.map((e) =>
      e.text === LEFT ? `보고 있던 질문이 ${LEFT}` : `맡길 질문이 끝났어요. ${e.text}`,
    ),
  );
  const about: string[] = [];
  for (const old of view.data?.items ?? []) {
    const item = items.get(old.message_id);
    if (!item || item.state === old.state) continue;
    if (item.state === 'handed_off' && here.pressed.has(item.message_id)) continue;
    const { label, guide } = stateText(item);
    spoken.add(`${item.room_name} 질문, ${label}. ${guide ?? ''}`.trim());
    about.push(item.message_id);
  }
  const kept = view.ended.filter((e) => !items.has(e.id));
  const next = {
    ...view,
    data,
    ended: ended.length > 0 || kept.length !== view.ended.length ? [...kept, ...ended] : view.ended,
  };
  if (spoken.size > 0) return say(next, [...spoken].join(' '), false, about);
  // Emptied whole: cutting out one sentence would make a screen reader repeat the rest.
  return view.message.about.every((id) => items.has(id)) ? next : say(next, '');
}

/** Questions in the server's order, with each ended one left where it was. */
export function rows({ data, ended }: QuestionsView): (AiInboxItem | EndedQuestion)[] {
  const waiting = [...ended].sort((a, b) => Date.parse(a.expiresAt) - Date.parse(b.expiresAt));
  const list: (AiInboxItem | EndedQuestion)[] = [];
  for (const item of data?.items ?? []) {
    while (waiting[0] && Date.parse(waiting[0].expiresAt) <= Date.parse(item.expires_at))
      list.push(waiting.shift() as EndedQuestion);
    list.push(item);
  }
  return [...list, ...waiting];
}
