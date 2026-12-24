import { useState } from 'react';

const presets = [
  {
    id: 'friends',
    name: '친구 단톡방',
    description: '친구들과 가볍게 이야기하고 부탁을 나누는 방',
    fields: ['일정', '취향', '기억해 둘 일'],
    examples: ['토요일 저녁 7시 이후 가능', '조용한 곳 좋아해요', '지난주 여행 영상 링크'],
  },
  {
    id: 'family',
    name: '가족 톡방',
    description: '가족끼리 부탁과 기억할 일을 챙기는 방',
    fields: ['일정', '먹지 못하는 음식', '생활 리듬', '기억해 둘 일'],
    examples: ['우유 사 오기', '평일 저녁 7시 전에는 통화 어려워요', '엄마 생신 3월 5일'],
  },
  {
    id: 'couple',
    name: '연인',
    description: '둘만의 일상을 편하게 챙기는 방',
    fields: ['취향', '생활 리듬', '기억해 둘 일'],
    examples: ['조용한 파스타집 좋아해요', '주말 오전에는 늦잠 자요', '성수동 파스타집 다시 가기'],
  },
  {
    id: 'group',
    name: '모임과 동호회',
    description: '모임이나 동호회의 일정과 준비물을 챙기는 방',
    fields: ['일정', '기억해 둘 일', '취향'],
    examples: ['목요일 저녁 8시 정기 모임', '이번 주 준비물: 책과 간식', '조용한 카페 좋아해요'],
  },
] as const;

export function SituationCardPresets() {
  const [selected, setSelected] = useState<string | null>(null);
  const details = presets.find(({ id }) => id === selected);

  return (
    <main
      className="mx-auto flex w-full max-w-shell flex-col gap-6 px-4 pb-6 text-ink"
      style={{ paddingTop: 20 }}
    >
      <header className="flex flex-col gap-2">
        <h1 className="text-headline font-semibold">내 사정 카드</h1>
        <p>내 사정을 적어 두는 카드예요. 지금은 연결한 AI에게 전달되지 않아요.</p>
      </header>
      <fieldset className="grid grid-cols-2 gap-2">
        <legend className="mb-2 font-bold">방 종류</legend>
        {presets.map(({ id, name }) => (
          <label
            key={id}
            className="flex min-h-12 cursor-pointer items-center gap-2 rounded-action border border-line bg-surface px-3 py-2 has-checked:border-brand has-checked:bg-brand-soft"
          >
            <input
              type="radio"
              name="situation-room-preset"
              checked={selected === id}
              onChange={() => setSelected(id)}
              className="focus-visible:outline-2 focus-visible:outline-brand-ink"
              style={{ accentColor: 'var(--color-brand)' }}
            />
            {name}
          </label>
        ))}
      </fieldset>
      {details && (
        <section
          aria-label={details.name}
          className="flex flex-col gap-4 rounded-md border border-line bg-surface p-4"
        >
          <p>{details.description}</p>
          <div>
            <h2 className="font-bold">먼저 적어 보세요</h2>
            <ol className="mt-2 list-decimal space-y-1 pl-5">
              {details.fields.map((field) => (
                <li key={field}>{field}</li>
              ))}
            </ol>
          </div>
          <div>
            <h2 className="font-bold">이렇게 적을 수 있어요</h2>
            <ul className="mt-2 space-y-1 text-sub">
              {details.examples.map((example) => (
                <li key={example}>{example}</li>
              ))}
            </ul>
          </div>
        </section>
      )}
    </main>
  );
}
