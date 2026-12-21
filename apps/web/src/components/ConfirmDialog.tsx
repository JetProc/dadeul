import * as Alert from '@radix-ui/react-alert-dialog';
import type { ReactNode } from 'react';
import { useCloseOnBack } from '../lib/navigation';

export function ConfirmDialog({
  title,
  description,
  action,
  busy,
  destructive = false,
  onCancel,
  onConfirm,
  children,
  returnFocus,
}: {
  title: string;
  description: string;
  action: string;
  busy: boolean;
  destructive?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
  children?: ReactNode;
  returnFocus: () => void;
}) {
  useCloseOnBack(() => {
    if (!busy) onCancel();
  });
  return (
    <Alert.Root
      open
      onOpenChange={(open) => {
        if (!open && !busy) onCancel();
      }}
    >
      <Alert.Portal>
        <Alert.Overlay className="dialog-overlay" />
        <Alert.Content
          aria-modal="true"
          className="confirmation-dialog flex flex-col gap-4 p-6 text-ink"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            returnFocus();
          }}
        >
          <Alert.Title className="text-xl font-bold">{title}</Alert.Title>
          <Alert.Description className="text-sm leading-relaxed break-keep text-sub">
            {description}
          </Alert.Description>
          {children}
          <div className="mt-2 flex gap-3">
            <Alert.Cancel className="felt-control felt-press flex-1 font-semibold" disabled={busy}>
              취소
            </Alert.Cancel>
            <Alert.Action
              className={
                destructive
                  ? 'felt-press min-h-12 flex-1 rounded-action border border-danger bg-danger px-4 font-semibold text-on-danger hover:bg-danger/90 disabled:opacity-50'
                  : 'felt-brand felt-press flex-1 font-semibold'
              }
              disabled={busy}
              onClick={(event) => {
                event.preventDefault();
                onConfirm();
              }}
            >
              {action}
            </Alert.Action>
          </div>
        </Alert.Content>
      </Alert.Portal>
    </Alert.Root>
  );
}
