import { withKoreanParticle } from '@dadeul/room-protocol';
import { Link } from 'react-router';
import { AppTabs } from '../../components/AppTabs';
import { FeltAccordion } from '../../components/FeltControls';
import { Icon } from '../../components/Icon';
import { MetaList } from '../../components/MetaList';
import { REVIEW_PATH } from '../review/rules';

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

const focus =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-ink';

function Stitches({ count }: { count: number }) {
  return (
    <span className="flex gap-1" aria-hidden="true">
      {[1, 2, 3, 4, 5].map((slot) => (
        <span
          key={slot}
          className={`h-1.5 w-5 rounded-full ${slot <= count ? 'bg-brand' : 'bg-fill ring-1 ring-line ring-inset'}`}
        />
      ))}
    </span>
  );
}

function Category({ category }: { category: MemoryCategorySummary }) {
  return (
    <li>
      <Link
        to={`/settings/agents/memory/${category.slug}`}
        className={`felt-surface felt-press flex min-h-12 items-center gap-3 rounded-card border border-line p-4 text-ink hover:bg-fill ${focus}`}
      >
        <span className="flex min-w-0 flex-1 flex-col gap-2">
          <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <h2 className="text-base font-semibold break-keep">{category.name}</h2>
            <span className="room-tag">
              {category.lock === 'closed' ? '나만' : '공유한 기억 있음'}
            </span>
          </span>
          <span className="flex flex-wrap items-center gap-2">
            <Stitches count={category.stitches} />
            <span className="text-meta text-sub-chip">{category.label}</span>
          </span>
          <span className="text-meta text-sub-chip">
            <MetaList
              className="flex-wrap"
              items={[
                <span key="known">
                  <strong className="font-semibold text-ink tabular-nums">
                    {category.confirmed_items}
                  </strong>
                  가지 알아요
                </span>,
                <span key="rules" className={category.active_rules ? 'text-brand-ink' : undefined}>
                  <strong className="font-semibold tabular-nums">{category.active_rules}</strong>
                  가지 대신 정해요
                </span>,
              ]}
            />
          </span>
        </span>
        <Icon name="chevron-right" size={18} className="shrink-0 text-sub-chip" />
      </Link>
    </li>
  );
}

function EmptyCategory({ category }: { category: MemoryCategorySummary }) {
  return (
    <li className="border-t border-dashed border-stitch/50 first:border-t-0">
      <Link
        to={`/settings/agents/memory/${category.slug}`}
        className={`felt-press flex min-h-12 items-center gap-3 rounded-action px-1 py-2 text-ink hover:bg-fill ${focus}`}
      >
        <span className="min-w-0 flex-1 text-base break-keep">{category.name}</span>
        <span className="text-meta text-sub-chip">{category.label}</span>
        <Icon name="chevron-right" size={18} className="shrink-0 text-sub-chip" />
      </Link>
    </li>
  );
}

export function MemoryHome({
  summary,
  showPreview = true,
  reviewCount,
}: {
  summary: MemoryHomeSummary;
  showPreview?: boolean;
  /** Questions to hand over plus items to decide; undefined while not fully known. */
  reviewCount?: number;
}) {
  const filled = summary.categories.filter((category) => category.filled);
  const empty = summary.categories.filter((category) => !category.filled);

  return (
    <div className="settings-shell felt-screen">
      <main className="mx-auto flex w-full max-w-[640px] flex-col gap-4 px-4 pt-[max(env(safe-area-inset-top),20px)] pb-6 text-ink">
        <header className="flex flex-col gap-1">
          <h1 className="font-title text-title font-bold text-ink">모인이 아는 나</h1>
          <p className="text-sm text-sub-chip">다들에 알려 준 것만 보여요</p>
        </header>
        {summary.assistant ? (
          <Link
            to={summary.connect_action.href}
            className={`felt-surface felt-soft-brand felt-press flex min-h-12 items-center justify-between gap-3 rounded-card border p-4 text-base font-semibold text-ink ${focus}`}
          >
            {withKoreanParticle(summary.assistant.provider_name, '와/과')} 함께 써요
            <Icon name="chevron-right" size={18} className="shrink-0 text-ink" />
          </Link>
        ) : (
          <Link
            to={summary.connect_action.href}
            className={`felt-brand felt-press inline-flex min-h-12 w-full items-center justify-center rounded-action bg-brand px-4 text-base font-semibold text-on-brand hover:bg-brand-ink ${focus}`}
          >
            {summary.connect_action.label}
          </Link>
        )}
        <Link
          to={REVIEW_PATH}
          className={`felt-surface felt-press flex min-h-12 items-center justify-between gap-3 rounded-card border border-line p-4 text-base font-semibold hover:bg-fill ${reviewCount ? 'text-brand-ink' : 'text-ink'} ${focus}`}
        >
          {reviewCount ? `받은편지함 ${reviewCount}개` : '받은편지함'}
          <Icon name="chevron-right" size={18} className="shrink-0" />
        </Link>
        {summary.pending_count > 0 && (
          <Link
            to="/settings/agents/queue"
            className={`felt-surface felt-press flex min-h-12 items-center justify-between gap-3 rounded-card border border-line p-4 text-base font-semibold text-brand-ink hover:bg-fill ${focus}`}
          >
            새로 알게 된 것 {summary.pending_count}개, 맞는지 봐 주세요
            <Icon name="chevron-right" size={18} className="shrink-0" />
          </Link>
        )}
        {filled.length > 0 && (
          <ul aria-label="기억이 있는 분야" className="grid gap-3 sm:grid-cols-2">
            {filled.map((category) => (
              <Category key={category.slug} category={category} />
            ))}
          </ul>
        )}
        {empty.length > 0 && (
          <FeltAccordion className="bg-surface">
            <summary className={`min-h-12 rounded-card px-1 text-base font-semibold ${focus}`}>
              {summary.empty_collapsed_label}
            </summary>
            <ul className="flex flex-col pb-2">
              {empty.map((category) => (
                <EmptyCategory key={category.slug} category={category} />
              ))}
            </ul>
          </FeltAccordion>
        )}
        {showPreview && (
          <Link
            className={`felt-control felt-press inline-flex min-h-12 w-full items-center justify-center rounded-action px-4 text-base font-semibold text-ink hover:bg-fill ${focus}`}
            to="/settings/agents/preview"
          >
            이 방에서 보이는 나
          </Link>
        )}
      </main>
      <AppTabs />
    </div>
  );
}
