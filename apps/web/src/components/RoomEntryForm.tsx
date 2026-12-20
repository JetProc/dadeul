import { CreateRoomInput, JoinRoomInput } from '@dadeul/room-protocol';
import { type FormEvent, useId, useState } from 'react';
import { useNavigate } from 'react-router';
import { InviteCodeNotFoundError, useEnterRoom } from '../api';
import { invitePath } from '../features/gate/safe-next';
import { useRoomAiGate } from '../features/gate/use-room-ai-gate';
import { FeltInput } from './FeltControls';

export type RoomEntryMode = 'create' | 'join';

const COPY = {
  create: {
    label: '방 이름',
    submit: '만들기',
    pending: '만드는 중',
    invalid: '방 이름을 1자 이상, 너무 길지 않게 적어 주세요.',
    failed: '방을 만들지 못했어요. 잠시 후 다시 시도해 주세요.',
  },
  join: {
    label: '초대 코드',
    submit: '참여하기',
    pending: '참여하는 중',
    invalid: '초대 코드를 적어 주세요.',
    failed: '참여하지 못했어요. 잠시 후 다시 시도해 주세요.',
  },
} as const;

/**
 * Create a room or join one with an invite code (spec 020 US1, US3). Input is checked with the
 * room-protocol schemas before any request; errors never repeat what was typed.
 */
export function RoomEntryForm({ mode, onCancel }: { mode: RoomEntryMode; onCancel: () => void }) {
  const copy = COPY[mode];
  const inputId = useId();
  const errorId = useId();
  const navigate = useNavigate();
  const enter = useEnterRoom();
  const gate = useRoomAiGate();
  const readOnly = gate.readOnly;
  const inviteFlow = mode === 'join' && readOnly;
  const blocked = readOnly && mode === 'create';
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (enter.isPending || blocked) return;
    const parsed =
      mode === 'create'
        ? CreateRoomInput.safeParse({ name: value })
        : JoinRoomInput.safeParse({ invite_code: value });
    if (!parsed.success) {
      setError(copy.invalid);
      return;
    }
    setError(null);
    if (inviteFlow) {
      navigate(invitePath((parsed.data as JoinRoomInput).invite_code));
      return;
    }
    const input =
      mode === 'create'
        ? { kind: 'create' as const, name: (parsed.data as CreateRoomInput).name }
        : { kind: 'join' as const, code: (parsed.data as JoinRoomInput).invite_code };
    enter.mutate(input, {
      onSuccess: (room) => navigate(`/rooms/${encodeURIComponent(room.id)}`),
      onError: (e) =>
        setError(
          e instanceof InviteCodeNotFoundError ? '초대 코드를 찾을 수 없어요.' : copy.failed,
        ),
    });
  };

  return (
    <form
      onSubmit={submit}
      noValidate
      className="felt-strip flex flex-wrap items-center gap-2 border-b border-line px-4 py-3 text-sm"
    >
      <label htmlFor={inputId} className="w-full text-meta text-sub">
        {copy.label}
      </label>
      <FeltInput
        id={inputId}
        autoFocus
        autoComplete="off"
        value={value}
        disabled={blocked}
        onChange={(e) => setValue(e.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        className="min-w-0 flex-1"
      />
      <button
        type="submit"
        disabled={enter.isPending || blocked}
        className="felt-brand felt-press min-h-11 rounded-md bg-brand px-4 font-semibold text-on-brand hover:bg-brand-ink disabled:opacity-50"
      >
        {enter.isPending ? copy.pending : copy.submit}
      </button>
      <button
        type="button"
        onClick={onCancel}
        className="felt-control felt-press min-h-11 rounded-md px-3 text-sm text-sub-chip"
      >
        취소
      </button>
      {blocked ? (
        <p className="w-full text-meta text-brand-ink">
          AI 연결이 끊겨 지금은 방을 만들 수 없어요. 다시 연결한 뒤 이용해 주세요.
        </p>
      ) : inviteFlow ? (
        <p className="w-full text-meta text-sub-chip">
          초대 코드를 확인한 뒤 AI 연결과 참여 확인을 거쳐요.
        </p>
      ) : null}
      {error ? (
        <p id={errorId} role="alert" className="w-full text-meta text-brand-ink">
          {error}
        </p>
      ) : null}
    </form>
  );
}
