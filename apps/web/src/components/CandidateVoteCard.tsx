import type { CandidatesMessage, Member } from '../api';
import { Avatar } from './Avatar';

export interface CandidateVoteCardProps {
  message: CandidatesMessage;
  members: Member[];
  /** Called with the best option's id when the user confirms it. */
  onConfirm?: (optionId: string) => void;
}

/**
 * Time candidates the server computed from everyone's delegation cards. The
 * option most members can make is highlighted and offered as the action.
 */
export function CandidateVoteCard({ message, members, onConfirm }: CandidateVoteCardProps) {
  const best = message.options.reduce<(typeof message.options)[number] | undefined>(
    (top, option) =>
      !top || option.availableMemberIds.length > top.availableMemberIds.length ? option : top,
    undefined,
  );
  const everyone = (ids: string[]) =>
    members.length > 0 && members.every((m) => ids.includes(m.id));
  const titleId = `${message.id}-title`;

  return (
    <section aria-labelledby={titleId} className="felt-surface rounded-card border border-line p-4">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h2 id={titleId} className="text-base font-semibold">
          {message.title}
        </h2>
        {message.caption ? <small className="text-meta text-sub">{message.caption}</small> : null}
      </div>
      <ul>
        {message.options.map((option) => {
          const isBest = option === best;
          const available = members.filter((m) => option.availableMemberIds.includes(m.id));
          const absent = members.filter((m) => !option.availableMemberIds.includes(m.id));
          const summary = [
            available.length ? `가능: ${available.map((m) => m.name).join(', ')}` : '',
            absent.length ? `어려움: ${absent.map((m) => m.name).join(', ')}` : '',
          ]
            .filter(Boolean)
            .join(' / ');
          return (
            <li
              key={option.id}
              data-best={isBest || undefined}
              data-selected={isBest ? 'true' : undefined}
              className={`mt-2 flex flex-wrap items-center justify-between gap-2 rounded-2xl border px-3 py-2 text-sm ${isBest ? 'border-brand bg-brand-soft' : 'border-line bg-surface'}`}
            >
              <span>
                {isBest ? <b className="font-semibold">{option.label}</b> : option.label}
                {isBest && everyone(option.availableMemberIds) ? (
                  <span className="ml-2 text-meta font-semibold text-brand-ink">전원 가능</span>
                ) : null}
              </span>
              <span role="img" aria-label={summary} className="flex flex-wrap gap-1">
                {members.map((m) => (
                  <Avatar
                    key={m.id}
                    name={m.name}
                    photoId={m.photoId}
                    tone={m.tone}
                    size="xs"
                    absent={!option.availableMemberIds.includes(m.id)}
                    decorative
                  />
                ))}
              </span>
            </li>
          );
        })}
      </ul>
      {best ? (
        <button
          type="button"
          onClick={() => onConfirm?.(best.id)}
          className="felt-brand felt-press mt-2 block min-h-12 w-full rounded-action bg-brand p-3 text-center text-base font-semibold text-on-brand hover:bg-brand-ink"
        >
          {best.actionLabel ?? '이 시간으로 정하기'}
        </button>
      ) : null}
    </section>
  );
}
