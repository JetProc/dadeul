import {
  ArrowUp,
  Bot,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  EllipsisVertical,
  Info,
  Link2,
  Lock,
  MessageSquareText,
  Plus,
  Search,
  Shield,
  Sparkles,
  UserRound,
  X,
} from 'lucide-react';
import type { SVGProps } from 'react';

const icons = {
  plus: Plus,
  link: Link2,
  search: Search,
  chat: MessageSquareText,
  ai: Bot,
  user: UserRound,
  'chevron-left': ChevronLeft,
  'chevron-right': ChevronRight,
  'chevron-down': ChevronDown,
  menu: EllipsisVertical,
  calendar: CalendarDays,
  send: ArrowUp,
  shield: Shield,
  lock: Lock,
  info: Info,
  close: X,
  check: Check,
  spark: Sparkles,
};
export type IconName = keyof typeof icons;
export const iconNames = Object.keys(icons) as IconName[];

export interface IconProps extends Omit<SVGProps<SVGSVGElement>, 'children'> {
  name: IconName;
  size?: number;
}

export function Icon({ name, size = 20, className = '', ...rest }: IconProps) {
  const Glyph = icons[name];
  return (
    <Glyph
      aria-hidden="true"
      focusable="false"
      data-icon={name}
      size={size}
      className={`shrink-0 ${className}`.trim()}
      {...rest}
    />
  );
}
