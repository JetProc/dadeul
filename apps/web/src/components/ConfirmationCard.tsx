import type { ConfirmationMessage } from '../api';

/** A confirmed plan, with what people did and what the AIs did as numbers. */
export function ConfirmationCard({ message }: { message: ConfirmationMessage }) {
  const titleId = `${message.id}-title`;
  return (
    <section aria-labelledby={titleId} className="rounded-[14px] border border-line bg-surface p-3">
      <h2 id={titleId} className="text-[11px] font-normal text-sub">
        약속이 확정됐어요
      </h2>
      <p className="mt-0.5 mb-2 text-[17px] font-bold">
        {message.when}
        {message.place ? (
          <span className="block text-[13px] font-medium text-sub">{message.place}</span>
        ) : null}
      </p>
      {message.stats.length > 0 ? (
        <dl className="flex border-t border-line pt-[9px]">
          {message.stats.map((stat) => (
            <div key={stat.label} className="flex flex-1 flex-col-reverse text-center">
              <dt className="text-[10.5px] text-sub">{stat.label}</dt>
              <dd className="text-base font-bold">{stat.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
    </section>
  );
}
