import { useMe } from '../api/auth';
import { usePendingReview } from '../api/review';
import { AppTabs } from '../components/AppTabs';
import { BackLink } from '../components/BackLink';
import { ReadOnlyBanner } from '../components/ReadOnlyBanner';
import { useRoomAiGate } from '../features/gate/use-room-ai-gate';
import { HistorySection } from '../features/review/HistorySection';
import { PendingSection } from '../features/review/PendingSection';
import { usePageTitle } from './RootLayout';

/** What waits for the owner's decision, and what their AI did before (spec 052). */
export function ReviewPage() {
  usePageTitle('확인할 것과 지난 기록');
  const owner = useMe().data?.id;
  return owner ? <Review key={owner} owner={owner} /> : null;
}

function Review({ owner }: { owner: string }) {
  const review = usePendingReview(owner);
  const { readOnly } = useRoomAiGate();
  return (
    <div className="settings-shell felt-screen">
      <header className="felt-strip sticky top-0 z-10 mx-auto flex min-h-14 w-full max-w-[640px] items-center gap-1 px-1 pt-[max(env(safe-area-inset-top),4px)] pb-1">
        <BackLink to="/settings/agents" label="뒤로 가기" />
        <h1 className="min-w-0 flex-1 truncate text-headline leading-tight font-semibold text-ink">
          확인할 것과 지난 기록
        </h1>
      </header>
      <main className="mx-auto flex w-full max-w-[640px] flex-col gap-8 px-4 pt-4 pb-6 text-ink">
        {readOnly ? <ReadOnlyBanner /> : null}
        <PendingSection owner={owner} review={review} />
        {review.rooms.data ? <HistorySection owner={owner} rooms={review.rooms.data} /> : null}
      </main>
      <AppTabs />
    </div>
  );
}
