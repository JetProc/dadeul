import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, type ReactNode, useRef, useState } from 'react';
import { useParams } from 'react-router';
import { useAiInbox } from '../api/ai-inbox';
import { useMe } from '../api/auth';
import { apiFetch } from '../api/http';
import { BackLink } from '../components/BackLink';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { MetaList } from '../components/MetaList';
import { Notice } from '../components/Notice';
import { useAiGate } from '../features/gate/context';
import {
  type MemoryCategorySummary,
  MemoryHome,
  type MemoryHomeSummary,
} from '../features/memory/MemoryHome';
import {
  MemorySharing,
  type SharableMemory,
  useMemorySharing,
} from '../features/memory/MemorySharing';
import { usePendingCount } from '../features/review/PendingSection';
import { usePageTitle } from './RootLayout';

const focus =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-ink';
const primary = `felt-brand felt-press inline-flex min-h-12 items-center justify-center rounded-action bg-brand px-4 text-base font-semibold text-on-brand hover:bg-brand-ink disabled:opacity-50 ${focus}`;
const secondary = `felt-control felt-press inline-flex min-h-12 items-center justify-center rounded-action bg-surface px-4 text-base font-semibold text-ink hover:bg-fill disabled:opacity-50 ${focus}`;

function SubPage({ title, children }: { title: string; children: ReactNode }) {
  usePageTitle(title);
  return (
    <div className="settings-shell felt-screen">
      <header className="felt-strip sticky top-0 z-10 mx-auto flex min-h-14 w-full max-w-[640px] items-center gap-1 px-1 pt-[max(env(safe-area-inset-top),4px)] pb-1">
        <BackLink to="/settings/agents" label="모인이 아는 나로 돌아가기" />
        <h1 className="min-w-0 flex-1 truncate text-headline leading-tight font-semibold text-ink">
          {title}
        </h1>
      </header>
      <main className="mx-auto flex w-full max-w-[640px] flex-col gap-4 px-4 pt-2 pb-6 text-ink">
        {children}
      </main>
    </div>
  );
}

export function MemoryBookPage() {
  usePageTitle('모인이 아는 나');
  const owner = useMe().data?.id;
  const query = useQuery({
    queryKey: ['memory-book', owner, 'home'],
    queryFn: () => apiFetch<MemoryHomeSummary>('/memory'),
    enabled: Boolean(owner),
    gcTime: 0,
  });
  if (!owner) return null;
  if (query.data) return <HomeWithReview owner={owner} summary={query.data} />;
  return <MemoryStatus failed={query.isError} retry={() => void query.refetch()} />;
}

function HomeWithReview({ owner, summary }: { owner: string; summary: MemoryHomeSummary }) {
  const pending = usePendingCount(owner);
  const inbox = useAiInbox(owner).data;
  // A held answer is already counted as something to decide.
  const open = inbox?.items.filter((item) => item.state === 'available').length;
  const count =
    pending === undefined || open === undefined || inbox?.has_more ? undefined : pending + open;
  return <MemoryHome summary={summary} showPreview={false} reviewCount={count} />;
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

interface Item extends SharableMemory {
  source_label: string;
  visibility_label: string;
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
  // 040 US2.3: a memory is deleted only after the owner confirms it.
  const [deleting, setDeleting] = useState<Item | null>(null);
  const deleteOpener = useRef<HTMLButtonElement | null>(null);
  const queryKey = ['memory-book', owner, 'category', category];
  const query = useQuery({
    queryKey,
    queryFn: () => apiFetch<CategoryView>(`/memory/categories/${encodeURIComponent(category)}`),
    gcTime: 0,
  });
  const gate = useAiGate();
  const sharingQuery = useMemorySharing(owner);
  const sharing = sharingQuery.data;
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

  // 040 FR-019: saved health memories can only be viewed and deleted.
  const readOnly = category === 'health';
  // The server names a memory as shared only while sharing is switched on.
  const roomsMissing =
    !sharing && sharingQuery.isError && query.data.items.some((item) => item.visibility === 'room');

  return (
    <SubPage title={query.data.category.name}>
      <p className="text-sm text-sub-chip">{query.data.category.label}</p>
      {readOnly ? (
        <p className="felt-surface rounded-card border border-line px-4 py-4 text-sm break-keep text-sub-chip">
          이 분류는 지금 새로 적거나 고칠 수 없어요. 저장한 기억은 보고 지울 수 있어요.
        </p>
      ) : (
        <form
          className="felt-surface flex flex-col gap-3 rounded-card border border-line p-4"
          onSubmit={create}
        >
          <label htmlFor="new-memory" className="text-sm font-semibold text-ink">
            기억해 둘 내용
          </label>
          <textarea
            id="new-memory"
            value={content}
            onChange={(event) => setContent(event.target.value)}
            maxLength={200}
            rows={3}
            className="felt-input min-h-24 w-full resize-none rounded-action px-3 py-2 text-base text-ink placeholder:text-sub-chip"
          />
          <div className="flex gap-2">
            {editing && (
              <button
                className={`${secondary} flex-1`}
                type="button"
                onClick={() => {
                  setEditing(null);
                  setContent('');
                }}
              >
                수정 취소
              </button>
            )}
            <button
              className={`${primary} flex-1`}
              type="submit"
              disabled={mutation.isPending || !content.trim()}
            >
              {editing ? '수정 저장' : '나만 볼 수 있게 저장'}
            </button>
          </div>
        </form>
      )}
      {roomsMissing ? (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-brand-ink">
          <span>공유한 방을 불러오지 못했어요.</span>
          <button type="button" className={secondary} onClick={() => void sharingQuery.refetch()}>
            다시 시도
          </button>
        </div>
      ) : null}
      {query.data.items.length > 0 && (
        <ul aria-label="기억한 내용" className="flex flex-col gap-3">
          {query.data.items.map((item) => (
            <li
              key={item.id}
              className="felt-surface flex flex-col gap-3 rounded-card border border-line p-4"
            >
              <div className="flex flex-col gap-1">
                <p className="text-base break-words text-ink">{item.content}</p>
                <p className="text-meta text-sub-chip">
                  <MetaList
                    items={[
                      item.source_label,
                      // A shared memory names its room in the chip below instead.
                      (sharing || roomsMissing) && item.visibility === 'room'
                        ? undefined
                        : item.visibility_label,
                    ]}
                  />
                </p>
              </div>
              {sharing || (roomsMissing && item.visibility === 'room') ? (
                <MemorySharing
                  owner={owner}
                  category={category}
                  memory={item}
                  sharing={sharing ?? undefined}
                  readOnly={gate.readOnly}
                  disabled={mutation.isPending}
                  onChanged={({ id, version }) =>
                    setEditing((open) => (open?.id === id ? { ...open, version } : open))
                  }
                />
              ) : null}
              <div className="flex gap-2">
                {!readOnly && (
                  <button
                    className={`${secondary} felt-compact flex-1 text-sm`}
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
                )}
                <button
                  className={`${secondary} felt-compact flex-1 text-sm text-brand-ink`}
                  type="button"
                  disabled={mutation.isPending}
                  onClick={(event) => {
                    deleteOpener.current = event.currentTarget;
                    setDeleting(item);
                  }}
                >
                  지우기
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {mutation.isError && (
        <p role="alert" className="text-sm text-brand-ink">
          기억을 변경하지 못했어요.
        </p>
      )}
      {deleting ? (
        <ConfirmDialog
          title="이 기억을 지울까요?"
          description="지운 기억은 되돌릴 수 없어요."
          action={mutation.isPending ? '지우는 중' : '지우기'}
          busy={mutation.isPending}
          destructive
          onCancel={() => setDeleting(null)}
          onConfirm={() =>
            mutation.mutate({ id: deleting.id }, { onSettled: () => setDeleting(null) })
          }
          returnFocus={() => deleteOpener.current?.focus()}
        >
          <p className="felt-surface rounded-card border border-line px-4 py-3 text-sm break-words text-ink">
            {deleting.content}
          </p>
        </ConfirmDialog>
      ) : null}
    </SubPage>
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
    <SubPage title="새로 알게 된 것">
      {query.data.utterances.length === 0 ? (
        <p className="felt-surface rounded-card border border-line px-4 py-4 text-sm text-sub-chip">
          지금 확인할 기억이 없어요.
        </p>
      ) : (
        <p className="text-sm text-sub-chip">대화에서 알게 된 내용이 맞는지 알려 주세요.</p>
      )}
      <ul className="flex flex-col gap-3">
        {query.data.utterances.map((candidate) => (
          <li
            key={candidate.id}
            className="felt-surface flex flex-col gap-3 rounded-card border border-line p-4"
          >
            <div className="flex flex-col gap-1">
              <span className="room-tag self-start">{candidate.source_room_name}</span>
              <p className="text-base break-words text-ink">{candidate.statement}</p>
            </div>
            <div className="flex gap-2">
              {(
                [
                  ['remember', '기억해'],
                  ['just_once', '이번만'],
                  ['wrong', '틀렸어'],
                ] as const
              ).map(([decision, label]) => (
                <button
                  key={decision}
                  className={`${decision === 'remember' ? primary : secondary} flex-1 px-2`}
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
      {mutation.isError && (
        <p role="alert" className="text-sm text-brand-ink">
          확인 내용을 반영하지 못했어요.
        </p>
      )}
    </SubPage>
  );
}
