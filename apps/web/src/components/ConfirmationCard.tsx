import type { ConfirmationMessage } from '../api';

/** A confirmed plan, with what people did and what the AIs did as numbers. */
export function ConfirmationCard({ message }: { message: ConfirmationMessage }) {
  const titleId = `${message.id}-title`;
  return (
    <section aria-labelledby={titleId} className="felt-surface rounded-card border border-line p-4">
      <h2 id={titleId} className="text-meta font-normal text-sub">
        약속이 확정됐어요
      </h2>
      <p className="mt-1 mb-2 font-title text-title font-bold">
        {message.when}
        {message.place ? (
          <span className="block text-sm font-semibold text-sub">{message.place}</span>
        ) : null}
      </p>
      {message.stats.length > 0 ? (
        <dl className="flex border-t border-line pt-3">
          {message.stats.map((stat) => (
            <div key={stat.label} className="flex flex-1 flex-col-reverse text-center">
              <dt className="text-meta text-sub">{stat.label}</dt>
              <dd className="text-base font-semibold tabular-nums">{stat.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
    </section>
  );
}
