import type { Member } from '../api';
import { serviceLabel } from '../api';
import { Avatar } from './Avatar';

export const PRIVACY_RULES_URL =
  'https://github.com/JetProc/dadeul/tree/c00bd1cf2a3cb3d0c04afa765e243fd025233c46/packages/privacy-guard';

export interface WatchBarProps {
  members: Member[];
  /** Where "보호 규칙" points. Defaults to the open-source rules in the repo. */
  rulesHref?: string;
}

/** "이 방을 보는 AI": every AI in the room, always visible, with a link to the protection rules. */
export function WatchBar({ members, rulesHref = PRIVACY_RULES_URL }: WatchBarProps) {
  const agents = members.filter((m) => m.service);
  return (
    <section
      aria-label="이 방을 보는 AI"
      className="felt-strip flex items-center gap-2 border-b border-line px-4 text-footnote text-sub-chip"
    >
      <span aria-hidden>이 방을 보는 AI</span>
      <ul className="flex min-w-0 overflow-x-auto items-center gap-2">
        {agents.map((m) => (
          <li key={m.id}>
            <Avatar
              name={m.name}
              tone={m.tone}
              size="sm"
              service={m.service}
              label={`${m.name}의 AI (${m.service ? serviceLabel[m.service] : ''})`}
            />
          </li>
        ))}
      </ul>
      <a
        href={rulesHref}
        target="_blank"
        rel="noreferrer"
        className="ml-auto inline-flex shrink-0 text-sm min-h-12 items-center px-1 font-semibold text-guard-chip"
      >
        보호 규칙
      </a>
    </section>
  );
}
