import { useQueryClient } from '@tanstack/react-query';
import { ChevronRight, X } from 'lucide-react';
import { useId, useState } from 'react';
import { ActionSheet } from './ActionSheet';
import { FeltInput } from './FeltControls';
import { Toast } from './Toast';

function saturdayMorning() {
  const date = new Date();
  date.setDate(date.getDate() + (6 - date.getDay() || 7));
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T09:00`;
}

// UI preview only. Neither opening the sheet nor confirming it invokes a model or a scheduler.
export function SuggestionBar({
  id,
  question,
  task,
}: {
  id: string;
  question: string;
  task: string;
}) {
  const client = useQueryClient();
  const taskId = useId();
  const timeId = useId();
  const key = ['reminder-preview', id];
  const [hidden, setHidden] = useState(() => client.getQueryData(key) === true);
  const [open, setOpen] = useState(false);
  const [approved, setApproved] = useState(false);
  const [title, setTitle] = useState(task);
  const [when, setWhen] = useState(saturdayMorning);

  function dismiss() {
    client.setQueryData(key, true);
    setHidden(true);
  }

  if (approved)
    return (
      <Toast
        tone="success"
        message="승인했어요. 미리보기에서는 알림이 오지 않아요."
        onClose={() => setApproved(false)}
      />
    );
  if (hidden) return null;
  return (
    <aside
      aria-label="제안"
      className="mx-3 mb-2 flex shrink-0 items-center rounded-[16px] border border-brand/15 bg-surface"
    >
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
        className="flex min-h-12 min-w-0 flex-1 items-center gap-3 rounded-[16px] py-2 pl-3 text-left hover:bg-brand-soft/40 active:bg-brand-soft"
      >
        <img src="/moin-192.png" alt="" width="28" height="28" className="shrink-0 rounded-[8px]" />
        <span className="min-w-0 flex-1">
          <span className="block text-meta font-semibold text-brand-ink [@media(max-height:700px)]:sr-only">
            모인의 제안 <span className="room-tag ml-1 align-[1px]">나만 보기</span>
          </span>
          <span className="mt-0.5 block truncate text-[15px] leading-snug font-semibold text-ink [@media(max-height:700px)]:mt-0">
            {question}
          </span>
        </span>
        <ChevronRight aria-hidden size={18} className="shrink-0 text-brand-ink" />
      </button>
      <button
        type="button"
        aria-label="닫기"
        onClick={dismiss}
        className="grid size-12 shrink-0 place-items-center rounded-full text-sub-chip hover:bg-fill"
      >
        <X aria-hidden size={18} />
      </button>
      {open && (
        <ActionSheet title="알림 확인" focusTitle busy={false} onDismiss={() => setOpen(false)}>
          <form
            className="flex flex-col gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (!title.trim() || !when) return;
              dismiss();
              setOpen(false);
              setApproved(true);
            }}
          >
            <label htmlFor={taskId} className="flex min-w-0 flex-col gap-2 text-sm font-semibold">
              할 일
              <FeltInput
                id={taskId}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                required
                maxLength={100}
                className="font-normal"
              />
            </label>
            <label htmlFor={timeId} className="flex min-w-0 flex-col gap-2 text-sm font-semibold">
              알림 시간
              <FeltInput
                id={timeId}
                type="datetime-local"
                required
                value={when}
                onChange={(e) => setWhen(e.target.value)}
                className="min-w-0 font-normal"
              />
            </label>
            <p className="text-sm leading-relaxed break-keep text-sub">
              미리보기에서는 승인해도 실제 알림이 예약되지 않아요.
            </p>
            <button
              type="submit"
              className="felt-brand felt-press w-full font-semibold"
              disabled={!title.trim() || !when}
            >
              승인하기
            </button>
          </form>
        </ActionSheet>
      )}
    </aside>
  );
}
