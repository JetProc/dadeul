import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { Link, useParams } from 'react-router';
import { useMe } from '../api/auth';
import { apiFetch } from '../api/http';
import { MetaList } from '../components/MetaList';
import { Notice } from '../components/Notice';
import {
  type MemoryCategorySummary,
  MemoryHome,
  type MemoryHomeSummary,
} from '../features/memory/MemoryHome';

const button =
  'felt-control min-h-11 rounded-sm border border-line bg-surface px-3 py-2 font-semibold';

export function MemoryBookPage() {
  const owner = useMe().data?.id;
  const query = useQuery({
    queryKey: ['memory-book', owner, 'home'],
    queryFn: () => apiFetch<MemoryHomeSummary>('/memory'),
    enabled: Boolean(owner),
    gcTime: 0,
  });
  if (query.data) return <MemoryHome summary={query.data} showPreview={false} />;
  if (!owner) return null;
  return <MemoryStatus failed={query.isError} retry={() => void query.refetch()} />;
}

function MemoryStatus({ failed, retry }: { failed: boolean; retry: () => void }) {
  return failed ? (
    <Notice
      role="alert"
      title="기억장을 불러오지 못했어요."
      action={{ label: '다시 시도', onClick: retry }}
    />
  ) : (
    <Notice loading title="기억장을 불러오는 중이에요." />
  );
}

interface Item {
  id: string;
  content: string;
  source_label: string;
  visibility_label: string;
  version: number;
}
interface CategoryView {
  category: Pick<MemoryCategorySummary, 'name' | 'label'>;
  items: Item[];
}

export function MemoryCategoryPage() {
  const owner = useMe().data?.id;
  const { category } = useParams();
  return owner && category ? (
    <CategoryEditor key={JSON.stringify([owner, category])} owner={owner} category={category} />
  ) : null;
}

function CategoryEditor({ owner, category }: { owner: string; category: string }) {
  const client = useQueryClient();
  const [content, setContent] = useState('');
  const [editing, setEditing] = useState<Item | null>(null);
  const queryKey = ['memory-book', owner, 'category', category];
  const query = useQuery({
    queryKey,
    queryFn: () => apiFetch<CategoryView>(`/memory/categories/${encodeURIComponent(category)}`),
    gcTime: 0,
  });
  const mutation = useMutation({
    mutationFn: (
      request:
        | { id: string }
        | { content: string }
        | { id: string; content: string; version: number },
    ) => {
      if ('id' in request) {
        const path = `/memory/items/${encodeURIComponent(request.id)}`;
        return 'version' in request
          ? apiFetch(path, {
              method: 'PATCH',
              body: { content: request.content, version: request.version },
            })
          : apiFetch(path, { method: 'DELETE' });
      }
      return apiFetch('/memory/items', {
        method: 'POST',
        body: {
          category,
          content: request.content,
          source: 'manual',
          public_field: 'none',
          field_level: 'none',
        },
      });
    },
    onSuccess: async (_, request) => {
      if ('id' in request && !('version' in request)) {
        if (editing?.id === request.id) {
          setEditing(null);
          setContent('');
        }
        client.setQueryData<CategoryView>(
          queryKey,
          (previous) =>
            previous && {
              ...previous,
              items: previous.items.filter((item) => item.id !== request.id),
            },
        );
      } else {
        setContent('');
        setEditing(null);
      }
      await client.invalidateQueries({ queryKey: ['memory-book', owner] });
    },
  });
  if (!query.data)
    return <MemoryStatus failed={query.isError} retry={() => void query.refetch()} />;
  function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!content.trim()) return;
    if (editing)
      mutation.mutate({ id: editing.id, version: editing.version, content: content.trim() });
    else mutation.mutate({ content: content.trim() });
  }

  return (
    <main className="felt-screen mx-auto h-full max-w-shell overflow-y-auto p-4">
      <Link className="inline-flex min-h-11 items-center underline" to="/settings/agents">
        내 AI 기억장
      </Link>
      <h1 className="font-title text-title">{query.data.category.name}</h1>
      <p className="text-sub">{query.data.category.label}</p>
      <form className="mt-4 grid gap-2" onSubmit={create}>
        <label htmlFor="new-memory">기억해 둘 내용</label>
        <textarea
          id="new-memory"
          value={content}
          onChange={(event) => setContent(event.target.value)}
          maxLength={200}
          rows={2}
          className="min-h-11 rounded-sm border border-line bg-surface px-3 py-2 text-base"
        />
        <button className={button} type="submit" disabled={mutation.isPending || !content.trim()}>
          {editing ? '수정 저장' : '나만 볼 수 있게 저장'}
        </button>
        {editing && (
          <button
            className={button}
            type="button"
            onClick={() => {
              setEditing(null);
              setContent('');
            }}
          >
            수정 취소
          </button>
        )}
      </form>
      <ul className="mt-4 grid gap-2">
        {query.data.items.map((item) => (
          <li
            key={item.id}
            className="flex flex-col gap-2 rounded-md border border-line bg-surface p-3"
          >
            <p className="break-words">{item.content}</p>
            <p className="text-sm text-sub">
              <MetaList items={[item.source_label, item.visibility_label]} />
            </p>
            <button
              className={`${button} self-start`}
              type="button"
              disabled={mutation.isPending}
              onClick={() => {
                setEditing(item);
                setContent(item.content);
                document.querySelector<HTMLElement>('#new-memory')?.focus();
              }}
            >
              수정
            </button>
            <button
              className={`${button} self-start`}
              type="button"
              disabled={mutation.isPending}
              onClick={() => mutation.mutate({ id: item.id })}
            >
              지우기
            </button>
          </li>
        ))}
      </ul>
      {mutation.isError && <p role="alert">기억을 변경하지 못했어요.</p>}
    </main>
  );
}

type Decision = 'remember' | 'just_once' | 'wrong';
interface Candidates {
  utterances: { id: string; statement: string; source_room_name: string }[];
}

export function MemoryQueuePage() {
  const owner = useMe().data?.id;
  return owner ? <Queue key={owner} owner={owner} /> : null;
}

function Queue({ owner }: { owner: string }) {
  const client = useQueryClient();
  const queryKey = ['memory-book', owner, 'candidates'];
  const query = useQuery({
    queryKey,
    queryFn: () => apiFetch<Candidates>('/memory/candidates'),
    gcTime: 0,
  });
  const mutation = useMutation({
    mutationFn: ({ id, decision }: { id: string; decision: Decision }) =>
      apiFetch<void>(`/memory/candidates/utterance/${encodeURIComponent(id)}/decision`, {
        method: 'POST',
        body: { decision },
      }),
    onSettled: async (_, error, { id }) => {
      if (!error)
        client.setQueryData<Candidates>(
          queryKey,
          (previous) =>
            previous && {
              utterances: previous.utterances.filter((candidate) => candidate.id !== id),
            },
        );
      await client.invalidateQueries({ queryKey: ['memory-book', owner] });
    },
  });
  if (!query.data)
    return <MemoryStatus failed={query.isError} retry={() => void query.refetch()} />;
  return (
    <main className="felt-screen mx-auto h-full max-w-shell overflow-y-auto p-4">
      <Link className="inline-flex min-h-11 items-center underline" to="/settings/agents">
        내 AI 기억장
      </Link>
      <h1 className="font-title text-title">새로 알게 된 것</h1>
      {query.data.utterances.length === 0 && <p className="mt-4">지금 확인할 기억이 없어요.</p>}
      <ul className="mt-4 grid gap-2">
        {query.data.utterances.map((candidate) => (
          <li
            key={candidate.id}
            className="grid gap-2 rounded-md border border-line bg-surface p-3"
          >
            <p className="text-sm text-sub">{candidate.source_room_name}</p>
            <p>{candidate.statement}</p>
            <div className="flex flex-wrap gap-2">
              {(
                [
                  ['remember', '기억해'],
                  ['just_once', '이번만'],
                  ['wrong', '틀렸어'],
                ] as const
              ).map(([decision, label]) => (
                <button
                  key={decision}
                  className={button}
                  type="button"
                  disabled={mutation.isPending}
                  onClick={() => mutation.mutate({ id: candidate.id, decision })}
                >
                  {label}
                </button>
              ))}
            </div>
          </li>
        ))}
      </ul>
      {mutation.isError && <p role="alert">확인 내용을 반영하지 못했어요.</p>}
    </main>
  );
}
