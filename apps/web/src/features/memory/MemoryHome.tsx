import { Link } from 'react-router';
import { AppTabs } from '../../components/AppTabs';
import { MetaList } from '../../components/MetaList';

export interface MemoryCategorySummary {
  slug: string;
  name: string;
  stitches: number;
  label: string;
  confirmed_items: number;
  active_rules: number;
  lock: 'half' | 'closed';
  filled: boolean;
}

export interface MemoryHomeSummary {
  assistant: { provider_name: string } | null;
  connect_action: { label: string; href: string };
  pending_count: number;
  categories: MemoryCategorySummary[];
  empty_collapsed_label: string;
}

const actionClass =
  'inline-flex min-h-11 items-center rounded-sm px-3 font-semibold underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-brand-ink';

function Category({ category }: { category: MemoryCategorySummary }) {
  return (
    <li>
      <Link
        to={`/settings/agents/memory/${category.slug}`}
        className="flex min-h-11 flex-col gap-2 rounded-md border border-line bg-surface p-4 focus-visible:outline-2 focus-visible:outline-brand-ink"
      >
        <div className="flex flex-wrap items-baseline justify-between gap-x-2">
          <h2 className="text-base font-bold">{category.name}</h2>
          <span className="text-sm text-sub">
            {category.lock === 'closed' ? '나만' : '공유한 기억 있음'}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="flex gap-1" aria-hidden="true">
            {[1, 2, 3, 4, 5].map((slot) => (
              <span
                key={slot}
                className={`h-2 w-4 rounded-full border border-stitch ${slot <= category.stitches ? 'border-brand bg-brand' : 'bg-fill'}`}
              />
            ))}
          </span>
          <span className="text-sm text-sub">{category.label}</span>
        </div>
        <p className="text-sm text-sub">
          <MetaList
            className="flex-wrap"
            items={[
              <span key="known">
                <strong className="text-base tabular-nums">{category.confirmed_items}</strong>가지
                알아요
              </span>,
              <span key="rules" className={category.active_rules ? 'text-brand-ink' : undefined}>
                <strong className="text-base tabular-nums">{category.active_rules}</strong>가지 대신
                정해요
              </span>,
            ]}
          />
        </p>
      </Link>
    </li>
  );
}

export function MemoryHome({
  summary,
  showPreview = true,
}: {
  summary: MemoryHomeSummary;
  showPreview?: boolean;
}) {
  const filled = summary.categories.filter((category) => category.filled);
  const empty = summary.categories.filter((category) => !category.filled);

  return (
    <div className="settings-shell bg-bg">
      <main className="mx-auto flex w-full max-w-shell flex-col gap-6 px-4 pt-6 pb-4 text-ink">
        <header className="flex flex-col items-start gap-2">
          <h1 className="font-title text-title text-ink">모인이 아는 나</h1>
          <p className="text-base text-sub">다들에 알려 준 것만 보여요</p>
          {summary.assistant && (
            <Link className={actionClass} to={summary.connect_action.href}>
              {summary.assistant.provider_name}와 함께 써요
            </Link>
          )}
          <Link className={actionClass} to={summary.connect_action.href}>
            {summary.connect_action.label}
          </Link>
        </header>
        {filled.length > 0 && (
          <ul aria-label="기억이 있는 분야" className="grid gap-2 sm:grid-cols-2">
            {filled.map((category) => (
              <Category key={category.slug} category={category} />
            ))}
          </ul>
        )}
        {empty.length > 0 && (
          <details>
            <summary className="min-h-11 cursor-pointer rounded-sm py-2 font-semibold focus-visible:outline-2 focus-visible:outline-brand-ink">
              {summary.empty_collapsed_label}
            </summary>
            <ul className="grid gap-2 sm:grid-cols-2">
              {empty.map((category) => (
                <Category key={category.slug} category={category} />
              ))}
            </ul>
          </details>
        )}
        <footer className="mt-auto flex flex-col items-start gap-2">
          {showPreview && (
            <Link className={actionClass} to="/settings/agents/preview">
              이 방에서 보이는 나
            </Link>
          )}
          {summary.pending_count > 0 && (
            <Link className={`${actionClass} w-full bg-surface`} to="/settings/agents/queue">
              새로 알게 된 것 {summary.pending_count}개, 맞는지 봐 주세요
            </Link>
          )}
        </footer>
      </main>
      <AppTabs />
    </div>
  );
}
