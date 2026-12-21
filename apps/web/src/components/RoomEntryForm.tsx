import { CreateRoomInput, JoinRoomInput, ROOM_NAME_MAX_LENGTH } from '@dadeul/room-protocol';
import { type FormEvent, useId, useState } from 'react';
import { useNavigate } from 'react-router';
import { InviteCodeNotFoundError, useEnterRoom } from '../api';
import { invitePath } from '../features/gate/safe-next';
import { useRoomAiGate } from '../features/gate/use-room-ai-gate';
import { fromState, popOverlay } from '../lib/navigation';
import { ActionSheet } from './ActionSheet';
import { FeltInput } from './FeltControls';

export type RoomEntryMode = 'create' | 'join';

const COPY = {
  create: {
    title: '채팅방 만들기',
    placeholder: '채팅방 이름을 입력해 주세요',
    label: '방 이름',
    submit: '만들기',
    pending: '만드는 중',
    invalid: `방 이름은 1~${ROOM_NAME_MAX_LENGTH}자로 입력해 주세요.`,
    failed: '방을 만들지 못했어요. 잠시 후 다시 시도해 주세요.',
  },
  join: {
    title: '채팅방 참여하기',
    placeholder: '초대 코드를 입력해 주세요',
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
      const code = (parsed.data as JoinRoomInput).invite_code;
      void popOverlay().then(() => navigate(invitePath(code)));
      return;
    }
    const input =
      mode === 'create'
        ? { kind: 'create' as const, name: (parsed.data as CreateRoomInput).name }
        : { kind: 'join' as const, code: (parsed.data as JoinRoomInput).invite_code };
    enter.mutate(input, {
      onSuccess: (room) =>
        // Remove the sheet's history step first so system back from the room returns to the list.
        void popOverlay().then(() =>
          navigate(`/rooms/${encodeURIComponent(room.id)}`, { state: fromState('/') }),
        ),
      onError: (e) =>
        setError(
          e instanceof InviteCodeNotFoundError ? '초대 코드를 찾을 수 없어요.' : copy.failed,
        ),
    });
  };

  return (
    <ActionSheet title={copy.title} busy={enter.isPending} onDismiss={onCancel}>
      <form onSubmit={submit} noValidate>
        <label htmlFor={inputId} className="mb-2 block text-sm font-semibold text-sub">
          {copy.label}
        </label>
        <FeltInput
          id={inputId}
          placeholder={copy.placeholder}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          value={value}
          readOnly={enter.isPending}
          disabled={blocked}
          onChange={(e) => {
            setValue(e.target.value);
            setError(null);
          }}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
        />
        {blocked ? (
          <p className="mt-2 text-footnote text-brand-ink">
            AI 연결이 끊겨 지금은 방을 만들 수 없어요. 다시 연결한 뒤 이용해 주세요.
          </p>
        ) : inviteFlow ? (
          <p className="mt-2 text-footnote text-sub-chip">
            초대 코드를 확인한 뒤 AI 연결과 참여 확인을 거쳐요.
          </p>
        ) : null}
        {error && (
          <p id={errorId} role="alert" className="mt-2 text-sm text-brand-ink">
            {error}
          </p>
        )}
        <button
          type="submit"
          disabled={!value.trim() || enter.isPending || blocked}
          className="felt-brand felt-press mt-6 min-h-12 w-full text-base font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-ink"
        >
          {enter.isPending ? copy.pending : copy.submit}
        </button>
      </form>
    </ActionSheet>
  );
}
