import { withKoreanParticle } from '@dadeul/room-protocol';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import { Link } from 'react-router';
import { useRoomAiAccess } from '../../api/agents';
import { ApiError, apiFetch } from '../../api/http';
import { ActionSheet } from '../../components/ActionSheet';
import { FeltRadio } from '../../components/FeltControls';
import {
  type DisclosureItem,
  disclosureField,
  levelLabel,
  sharedMemoryFields,
  sharedMemoryOptions,
} from '../disclosure/fields';

const focus =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-ink';
const secondary = `felt-control felt-press felt-compact inline-flex min-h-12 items-center justify-center rounded-action bg-surface px-4 text-sm font-semibold text-ink hover:bg-fill disabled:opacity-50 ${focus}`;

/** `GET /memory/sharing`: the owner's rooms and what each room's levels let through now. */
interface Sharing {
  rooms: { room_id: string; name: string; allowed: Partial<Record<string, boolean>> }[];
}
type SharingRoom = Sharing['rooms'][number];

export interface SharableMemory {
  id: string;
  content: string;
  version: number;
  visibility?: 'room' | 'owner_only';
  visibility_room_id?: string | null;
}

/** Undefined while unknown, and null when the server has sharing switched off. */
export function useMemorySharing(owner: string) {
  return useQuery({
    queryKey: ['memory-book', owner, 'sharing'],
    queryFn: () =>
      apiFetch<Sharing>('/memory/sharing').catch((error: unknown) => {
        if (error instanceof ApiError && error.status === 404) return null;
        throw error;
      }),
    gcTime: 0,
    retry: false,
  });
}

/** The room setting that covers a category, as the room's privacy screen names it (FR-020). */
function coveringSetting(category: string): { label: string; option: string } | null {
  const card: Partial<Record<string, [DisclosureItem, string]>> = {
    schedule: ['time', 'details'],
    food: ['food', 'preferences'],
  };
  const covered = card[category];
  if (covered)
    return { label: disclosureField(covered[0]).label, option: levelLabel(covered[0], covered[1]) };
  const field = sharedMemoryFields.find(([key]) => key === category);
  return field ? { label: field[1], option: sharedMemoryOptions.shared } : null;
}

function blockedText(category: string): string {
  const setting = coveringSetting(category);
  return setting
    ? `아직 내 AI가 읽지 못해요. 이 방의 공개 설정 ‘${setting.label}’에서 ${withKoreanParticle(`‘${setting.option}’`, '을/를')} 골라 주세요.`
    : '';
}

const AI_OFF = '이 방에서 내 AI를 허용하면 읽을 수 있어요.';

/** True only when the owner's AI is known to be switched off in the room. */
const useAiOff = (roomId: string | undefined) => useRoomAiAccess(roomId).data?.allowed === false;

/**
 * Sharing one memory to one room, or hiding it again (spec 040 US11). The page renders this only
 * while the server has sharing switched on. Without the list of rooms, a shared memory can still
 * be hidden.
 */
export function MemorySharing({
  owner,
  category,
  memory,
  sharing,
  readOnly,
  disabled,
  onChanged,
}: {
  owner: string;
  category: string;
  memory: SharableMemory;
  sharing: Sharing | undefined;
  readOnly: boolean;
  disabled: boolean;
  /** The server's new version of the memory, so an open edit can still be saved. */
  onChanged: (memory: SharableMemory) => void;
}) {
  const client = useQueryClient();
  const [picking, setPicking] = useState(false);
  const change = useMutation({
    mutationFn: (roomId: string | null) =>
      apiFetch<{ item: SharableMemory }>(`/memory/items/${encodeURIComponent(memory.id)}`, {
        method: 'PATCH',
        body: {
          version: memory.version,
          visibility: roomId ? { kind: 'room', room_id: roomId } : { kind: 'owner_only' },
        },
      }),
    onSuccess: ({ item }) => {
      setPicking(false);
      onChanged(item);
    },
    onSettled: () => client.invalidateQueries({ queryKey: ['memory-book', owner] }),
  });
  const shared = memory.visibility === 'room';
  const room = shared
    ? sharing?.rooms.find(({ room_id }) => room_id === memory.visibility_room_id)
    : undefined;
  const aiOff = useAiOff(room?.room_id);
  if (!coveringSetting(category)) return null;

  const failure = change.isError ? (
    <p role="alert" className="text-sm text-brand-ink">
      {failureText(change.error, change.variables !== null)}
    </p>
  ) : null;

  if (shared)
    return (
      <div className="flex flex-col gap-2 text-footnote break-keep text-sub">
        <span className="room-tag max-w-full self-start [overflow-wrap:anywhere]">
          이 방 사람들{room ? `: ${room.name}` : ''}
        </span>
        {room && (aiOff || !room.allowed[category]) ? (
          <>
            {aiOff ? <p className="font-semibold text-ink">{AI_OFF}</p> : null}
            {room.allowed[category] ? null : (
              <p className="text-guard-chip">{blockedText(category)}</p>
            )}
            <Link to={`/rooms/${encodeURIComponent(room.room_id)}/privacy`} className={secondary}>
              이 방의 공개 설정 열기
            </Link>
          </>
        ) : null}
        <button
          type="button"
          className={secondary}
          disabled={disabled || change.isPending}
          onClick={() => change.mutate(null)}
        >
          나만 보기로 바꾸기
        </button>
        {failure}
      </div>
    );

  if (!sharing) return null;
  return (
    <div className="flex flex-col gap-2 text-footnote break-keep text-sub">
      <button
        type="button"
        aria-haspopup="dialog"
        className={secondary}
        disabled={disabled || readOnly || sharing.rooms.length === 0}
        onClick={() => {
          change.reset();
          setPicking(true);
        }}
      >
        방에 공유
      </button>
      {readOnly ? (
        <p>AI 연결이 끊겨 지금은 공유할 수 없어요. 다시 연결한 뒤 공유해 주세요.</p>
      ) : sharing.rooms.length === 0 ? (
        <p>공유할 방이 없어요.</p>
      ) : null}
      {picking ? (
        <RoomPicker
          category={category}
          memory={memory}
          rooms={sharing.rooms}
          busy={change.isPending}
          onDismiss={() => setPicking(false)}
          onPick={(roomId) => change.mutate(roomId)}
        >
          {failure}
        </RoomPicker>
      ) : (
        failure
      )}
    </div>
  );
}

function failureText(error: unknown, sharing: boolean): string {
  if (error instanceof ApiError && error.status === 409)
    return '그사이 기억이 바뀌었어요. 다시 확인해 주세요.';
  return sharing
    ? '공유하지 못했어요. 다시 시도해 주세요.'
    : '나만 보기로 바꾸지 못했어요. 다시 시도해 주세요.';
}

function RoomPicker({
  category,
  memory,
  rooms,
  busy,
  onDismiss,
  onPick,
  children,
}: {
  category: string;
  memory: SharableMemory;
  rooms: SharingRoom[];
  busy: boolean;
  onDismiss: () => void;
  onPick: (roomId: string) => void;
  children: ReactNode;
}) {
  const [picked, setPicked] = useState<string | null>(null);
  const room = rooms.find(({ room_id }) => room_id === picked);
  const aiOff = useAiOff(room?.room_id);
  return (
    <ActionSheet title="어느 방에 공유할까요?" focusTitle busy={busy} onDismiss={onDismiss}>
      <div className="flex flex-col gap-3 break-keep [overflow-wrap:anywhere]">
        <p className="rounded-xl bg-ai-surface px-3.5 py-3 text-sm text-ink">{memory.content}</p>
        <p className="text-sm text-sub">내 AI가 이 방에서 읽고 말할 수 있어요.</p>
        <fieldset disabled={busy} className="min-w-0 border-0 p-0">
          <legend className="sr-only">공유할 방</legend>
          <div className="felt-surface felt-list max-h-[40dvh] overflow-y-auto rounded-card border border-line">
            {rooms.map(({ room_id, name }) => (
              <FeltRadio
                key={room_id}
                name="share-room"
                value={room_id}
                label={name}
                checked={picked === room_id}
                onChange={() => setPicked(room_id)}
              />
            ))}
          </div>
        </fieldset>
        {aiOff ? <p className="text-footnote font-semibold text-ink">{AI_OFF}</p> : null}
        {room && !room.allowed[category] ? (
          <p className="text-footnote text-guard-chip">{blockedText(category)}</p>
        ) : null}
        {children}
        <button
          type="button"
          disabled={!room || busy}
          onClick={() => room && onPick(room.room_id)}
          className={`felt-brand felt-press inline-flex min-h-12 items-center justify-center rounded-action bg-brand px-4 text-base font-semibold text-on-brand hover:bg-brand-ink disabled:opacity-50 ${focus}`}
        >
          이 방에 공유
        </button>
      </div>
    </ActionSheet>
  );
}
