import * as Dialog from '@radix-ui/react-dialog';
import { type ReactNode, useState, useSyncExternalStore } from 'react';
import { Drawer } from 'vaul';
import { useCloseOnBack } from '../lib/navigation';
import { Icon } from './Icon';

const desktop = window.matchMedia?.('(min-width: 48rem)');
function subscribe(update: () => void) {
  desktop?.addEventListener('change', update);
  return () => desktop?.removeEventListener('change', update);
}

export function ActionSheet({
  title,
  focusTitle = false,
  onDismiss,
  busy,
  children,
}: {
  title: string;
  focusTitle?: boolean;
  onDismiss: () => void;
  busy: boolean;
  children: ReactNode;
}) {
  const wide = useSyncExternalStore(subscribe, () => desktop?.matches ?? true);
  const [opener] = useState(() => {
    const active = document.activeElement;
    if (!(active instanceof HTMLElement)) return null;
    return {
      element: active,
      keyboard: active.matches?.(':focus-visible') ?? false,
    };
  });
  // System back closes the sheet first instead of leaving the page (Material predictive back).
  useCloseOnBack(() => {
    if (!busy) onDismiss();
  });
  const Sheet = wide ? Dialog : Drawer;
  return (
    <Sheet.Root
      open
      {...(wide ? {} : { dismissible: !busy, autoFocus: true })}
      onOpenChange={(open) => {
        if (!open && !busy) onDismiss();
      }}
    >
      <Sheet.Portal>
        <Sheet.Overlay className="dialog-overlay" />
        <Sheet.Content
          aria-describedby={undefined}
          className="action-sheet"
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            const sheet = event.target as HTMLElement;
            const initial = sheet.querySelector<HTMLElement>(
              focusTitle ? '[data-sheet-title]' : 'input:not([type=file]), [data-initial-focus]',
            );
            (initial ?? sheet).focus({ preventScroll: true });
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            if (
              opener?.keyboard &&
              opener.element.isConnected &&
              document.activeElement === document.body
            )
              opener.element.focus();
          }}
        >
          {!wide && (
            <div aria-hidden="true" className="flex h-8 items-center justify-center">
              <span className="h-1 w-10 rounded-full bg-line" />
            </div>
          )}
          <div className="px-6 pb-[max(env(safe-area-inset-bottom),24px)]" data-vaul-no-drag="">
            <header className="mb-4 flex items-center justify-between gap-2 md:pt-4">
              <Sheet.Title
                data-sheet-title=""
                tabIndex={-1}
                className="text-[22px] font-bold text-ink outline-none"
              >
                {title}
              </Sheet.Title>
              <Sheet.Close
                disabled={busy}
                aria-label="닫기"
                className="felt-press -mr-3 grid size-12 place-items-center rounded-full text-sub hover:bg-fill focus-visible:outline-2 focus-visible:outline-brand"
              >
                <Icon name="close" size={22} />
              </Sheet.Close>
            </header>
            {children}
          </div>
        </Sheet.Content>
      </Sheet.Portal>
    </Sheet.Root>
  );
}
