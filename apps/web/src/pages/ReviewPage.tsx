import { type RefObject, useEffect, useLayoutEffect, useRef } from 'react';
import { useLocation } from 'react-router';
import { useAiInbox } from '../api/ai-inbox';
import { useMe } from '../api/auth';
import { usePendingReview } from '../api/review';
import { AppTabs } from '../components/AppTabs';
import { BackLink } from '../components/BackLink';
import { ReadOnlyBanner } from '../components/ReadOnlyBanner';
import { useRoomAiGate } from '../features/gate/use-room-ai-gate';
import { HistorySection } from '../features/review/HistorySection';
import { PendingSection, pendingItems, refetchPending } from '../features/review/PendingSection';
import { QuestionsSection } from '../features/review/QuestionsSection';
import { usePageTitle } from './RootLayout';

/**
 * Questions to hand over (spec 063), what waits for the owner's decision, and what their AI did
 * before (spec 052).
 */
export function ReviewPage() {
  usePageTitle('받은편지함');
  const owner = useMe().data?.id;
  return owner ? <Review key={owner} owner={owner} /> : null;
}

const PIN_MS = 10_000;

/**
 * `#pending` opens the screen at '확인할 것'. Questions above it can arrive later, so hold that
 * heading in view for a moment, until the owner moves on their own.
 */
function usePendingTarget() {
  const { hash, key } = useLocation();
  const main = useRef<HTMLElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: pressing the same link again has a new key.
  useLayoutEffect(() => {
    const page = main.current;
    const heading = hash === '#pending' ? document.getElementById('pending') : null;
    if (!page || !heading) return;
    const show = () => heading.scrollIntoView?.({ block: 'start' });
    heading.focus({ preventScroll: true });
    show();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(show);
    for (const part of Array.from(page.children)) observer.observe(part);
    const stop = () => observer.disconnect();
    const moves = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const;
    for (const name of moves) window.addEventListener(name, stop, { passive: true });
    const timer = setTimeout(stop, PIN_MS);
    return () => {
      stop();
      clearTimeout(timer);
      for (const name of moves) window.removeEventListener(name, stop);
    };
  }, [hash, key]);
  return main;
}

/**
 * Firefox does not scroll to a focused button that is partly visible, so the tabs can cover it.
 * Only for a Tab pressed on this page: coming back from another browser tab repeats the focus
 * event, and Ctrl+Tab releases its Tab key here, but the owner must stay where they scrolled.
 */
function useTabIntoView(main: RefObject<HTMLElement | null>) {
  useEffect(() => {
    let pressed = false;
    const down = (event: KeyboardEvent) => {
      pressed = event.key === 'Tab' && !event.ctrlKey && !event.metaKey;
    };
    const up = (event: KeyboardEvent) => {
      if (event.key !== 'Tab' || !pressed) return;
      pressed = false;
      const target = document.activeElement;
      if (main.current?.contains(target) && target?.matches('a, button'))
        target.scrollIntoView?.({ block: 'nearest' });
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  }, [main]);
}

/** Run `action` when `value` changes, but not for the first known value. */
function useOnChange(value: string | undefined, action: () => void) {
  const run = useRef(action);
  run.current = action;
  const seen = useRef(value);
  useEffect(() => {
    const before = seen.current;
    seen.current = value;
    if (before !== undefined && value !== undefined && before !== value) run.current();
  }, [value]);
}

function Review({ owner }: { owner: string }) {
  const review = usePendingReview(owner);
  const inbox = useAiInbox(owner, true);
  const { readOnly } = useRoomAiGate();
  const main = usePendingTarget();
  useTabIntoView(main);

  // A hold shows in both parts: read the other one as soon as either learns of a change.
  useOnChange(
    inbox.data?.items.flatMap((i) => (i.state === 'needs_review' ? [i.message_id] : [])).join(' '),
    () => refetchPending(review),
  );
  useOnChange(
    review.rooms.data &&
      pendingItems(review)
        .map((i) => i.id)
        .join(' '),
    () => void inbox.refetch(),
  );

  return (
    <div className="settings-shell felt-screen inbox-screen">
      <header className="felt-strip sticky top-0 z-10 mx-auto flex min-h-14 w-full max-w-[640px] items-center gap-1 px-1 pt-[max(env(safe-area-inset-top),4px)] pb-1">
        <BackLink to="/settings/agents" label="뒤로 가기" />
        <h1 className="min-w-0 flex-1 truncate text-headline leading-tight font-semibold text-ink">
          받은편지함
        </h1>
      </header>
      <main
        ref={main}
        className="mx-auto flex w-full max-w-[640px] flex-col gap-8 px-4 pt-4 pb-6 text-ink"
      >
        {readOnly ? <ReadOnlyBanner /> : null}
        <QuestionsSection owner={owner} inbox={inbox} />
        <PendingSection owner={owner} review={review} />
        {review.rooms.data ? <HistorySection owner={owner} rooms={review.rooms.data} /> : null}
      </main>
      <AppTabs />
    </div>
  );
}
