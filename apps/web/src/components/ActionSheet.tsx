import * as Dialog from '@radix-ui/react-dialog';
import {
  type CSSProperties,
  type ReactNode,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
} from 'react';
import { Drawer } from 'vaul';
import { useCloseOnBack } from '../lib/navigation';
import { Icon } from './Icon';

const desktop = window.matchMedia?.('(min-width: 48rem)');
function subscribe(update: () => void) {
  desktop?.addEventListener('change', update);
  return () => desktop?.removeEventListener('change', update);
}

// A fixed sheet normally sits at the layout viewport's bottom. Pinch zoom can put
// that edge outside the visible viewport, even when the focused button is on it.
function zoomedBounds(viewport: VisualViewport | null): CSSProperties | undefined {
  if (!viewport || viewport.scale <= 1) return;
  return {
    left: viewport.offsetLeft,
    right: 'auto',
    top: 'auto',
    bottom: Math.max(0, window.innerHeight - viewport.offsetTop - viewport.height),
    width: viewport.width,
    maxHeight: viewport.height,
    margin: 0,
    touchAction: 'pan-y pinch-zoom',
  };
}

function useZoomedBounds(enabled: boolean) {
  const viewport = enabled ? window.visualViewport : null;
  const [bounds, setBounds] = useState(() => zoomedBounds(viewport));
  useLayoutEffect(() => {
    if (!viewport) return;
    const sync = () => setBounds(zoomedBounds(viewport));
    viewport.addEventListener('resize', sync);
    viewport.addEventListener('scroll', sync);
    return () => {
      viewport.removeEventListener('resize', sync);
      viewport.removeEventListener('scroll', sync);
    };
  }, [viewport]);
  return bounds;
}

export function ActionSheet({
  title,
  focusTitle = false,
  fitVisualViewport = false,
  onDismiss,
  busy,
  children,
}: {
  title: string;
  focusTitle?: boolean;
  fitVisualViewport?: boolean;
  onDismiss: () => void;
  busy: boolean;
  children: ReactNode;
}) {
  const bounds = useZoomedBounds(fitVisualViewport);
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
          style={bounds}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            const sheet = event.target as HTMLElement;
            const initial = sheet.querySelector<HTMLElement>(
              focusTitle ? '[data-sheet-title]' : 'input:not([type=file]), [data-initial-focus]',
            );
            (initial ?? sheet).focus({ preventScroll: true });
            if (bounds && initial) {
              sheet.scrollTop = Math.max(
                0,
                initial.offsetTop + initial.offsetHeight + 4 - sheet.clientHeight,
              );
            }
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
          {!wide && !bounds && (
            <div aria-hidden="true" className="flex h-8 items-center justify-center">
              <span className="h-1 w-10 rounded-full bg-line" />
            </div>
          )}
          <div
            className={
              bounds
                ? 'px-3 pt-3 pb-[max(env(safe-area-inset-bottom),12px)]'
                : 'px-6 pb-[max(env(safe-area-inset-bottom),24px)]'
            }
            data-vaul-no-drag=""
          >
            <header className="mb-4 flex items-center justify-between gap-2 md:pt-4">
              <Sheet.Title
                data-sheet-title=""
                tabIndex={-1}
                className={`text-[22px] font-bold text-ink outline-none${bounds ? ' min-w-0 break-keep [overflow-wrap:anywhere]' : ''}`}
              >
                {title}
              </Sheet.Title>
              <Sheet.Close
                disabled={busy}
                aria-label="닫기"
                className={`felt-press -mr-3 grid size-12 place-items-center rounded-full text-sub hover:bg-fill focus-visible:outline-2 focus-visible:outline-brand${bounds ? ' shrink-0' : ''}`}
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
