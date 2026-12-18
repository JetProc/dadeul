import type { ReactNode, SVGProps } from 'react';

export type IconName =
  | 'plus'
  | 'link'
  | 'search'
  | 'chat'
  | 'ai'
  | 'user'
  | 'chevron-left'
  | 'chevron-right'
  | 'chevron-down'
  | 'menu'
  | 'calendar'
  | 'send'
  | 'shield'
  | 'info'
  | 'close'
  | 'check'
  | 'spark';

export const iconNames: IconName[] = [
  'plus',
  'link',
  'search',
  'chat',
  'ai',
  'user',
  'chevron-left',
  'chevron-right',
  'chevron-down',
  'menu',
  'calendar',
  'send',
  'shield',
  'info',
  'close',
  'check',
  'spark',
];

const paths: Record<IconName, ReactNode> = {
  plus: (
    <>
      <path d="M12 5.2c.2 2.3.1 4.6 0 6.9.1 2.4.1 4.7-.1 6.9" />
      <path d="M5.1 12.1c2.3-.2 4.6-.1 6.9-.1 2.3 0 4.6 0 6.9.1" />
    </>
  ),
  link: (
    <>
      <path d="M10.2 13.1c1.7 1.9 4.6 2 6.4.3l3.1-3c1.9-1.9 1.8-5-.2-6.8-1.8-1.7-4.6-1.5-6.3.3l-1.7 1.7" />
      <path d="M13.8 10.9c-1.7-1.9-4.6-2-6.4-.3l-3.1 3c-1.9 1.9-1.8 5 .2 6.8 1.8 1.7 4.6 1.5 6.3-.3l1.7-1.7" />
    </>
  ),
  search: (
    <>
      <path d="M19 11c.2 4.4-3.3 8.1-7.7 8.1S3.4 15.5 3.4 11.2 7 3.4 11.3 3.4c4.4 0 7.8 3.5 7.7 7.6Z" />
      <path d="M16.8 16.7c1.4 1.3 2.7 2.8 4 4.2" />
    </>
  ),
  chat: (
    <>
      <path d="M20.8 14.9c0 1.2-.9 2.1-2 2.1H7.4l-4 3.8.1-13.6c0-1.1 1-2 2.1-2h13.2c1.1 0 2 .9 2 2Z" />
      <path d="M7.6 10.1h8.8M7.6 13.4h5.6" />
    </>
  ),
  ai: (
    <>
      <path d="M8.2 7.1h7.6c2.5 0 4.5 2 4.5 4.5v2.8c0 2.5-2 4.5-4.5 4.5H8.2c-2.5 0-4.5-2-4.5-4.5v-2.8c0-2.5 2-4.5 4.5-4.5Z" />
      <path d="M12.1 7V3.6" />
      <circle cx="9.6" cy="13.2" r="1.1" fill="currentColor" stroke="none" />
      <circle cx="14.5" cy="13.2" r="1.1" fill="currentColor" stroke="none" />
      <path d="M3.9 12.4H2.5M21.5 12.4h-1.4" />
    </>
  ),
  user: (
    <>
      <path d="M20 20.8v-1.9c0-2.2-1.8-3.9-4-3.9H8c-2.2 0-4 1.7-4 3.9v1.9" />
      <path d="M16.2 7.2c0 2.3-1.9 4.2-4.2 4.2S7.8 9.5 7.8 7.2 9.7 3 12 3s4.2 1.9 4.2 4.2Z" />
    </>
  ),
  'chevron-left': <path d="M15.2 18.1c-2.1-2-4.2-4.1-6.2-6.2 2-2.1 4-4.2 6.1-6.1" />,
  'chevron-right': <path d="M8.8 5.9c2.1 2 4.2 4.1 6.2 6.2-2 2.1-4 4.2-6.1 6.1" />,
  'chevron-down': <path d="M5.9 8.8c2 2.1 4.1 4.2 6.2 6.2 2.1-2 4.2-4 6.1-6.1" />,
  menu: (
    <>
      <circle cx="12" cy="5.2" r="1.5" fill="currentColor" stroke="none" />
      <circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none" />
      <circle cx="12" cy="18.8" r="1.5" fill="currentColor" stroke="none" />
    </>
  ),
  calendar: (
    <>
      <path d="M6.2 5.2h11.6c1.2 0 2.1.9 2.1 2.1v11.4c0 1.2-.9 2.1-2.1 2.1H6.2c-1.2 0-2.1-.9-2.1-2.1V7.3c0-1.2.9-2.1 2.1-2.1Z" />
      <path d="M8.1 3.1v4.1M15.9 3.1v4.1M4.1 10.2h15.8" />
    </>
  ),
  send: (
    <>
      <path d="M12.1 19.2c0-4.7 0-9.4-.1-14.1" />
      <path d="M5.2 12.2c2.3-2.4 4.6-4.7 6.9-7.1 2.3 2.4 4.6 4.8 6.8 7.2" />
    </>
  ),
  shield: (
    <>
      <path d="M12 21.7c4.6-2 8.1-4.9 8.1-10.1V5.2L12 2.1 3.9 5.2v6.4c0 5.2 3.5 8.1 8.1 10.1Z" />
      <path d="M8.3 11.8c1.3 1.1 2.4 2.3 3.6 3.8 1.4-2.1 2.8-4 4.4-5.7" />
    </>
  ),
  info: (
    <>
      <path d="M21 12c0 4.9-4 8.9-8.9 8.9S3.2 16.9 3.2 12s4-8.9 8.9-8.9 8.9 4 8.9 8.9Z" />
      <path d="M12 11.2v5.1M12 7.7v.2" />
    </>
  ),
  close: (
    <>
      <path d="M6.2 6c3.9 3.9 7.8 7.9 11.7 11.9" />
      <path d="M17.9 6.1C14 10 10.1 13.9 6.1 17.9" />
    </>
  ),
  check: <path d="M4.7 12.4c2.1 1.8 4 3.7 5.8 5.7 2.8-3.7 5.7-7.4 8.8-10.9" />,
  spark: (
    <>
      <path d="M12 3.2c.4 3 .6 5.9 0 8.8M12 12.2c-2.7-.5-5.4-.6-8.1-.1M12 12c1 2.7 2.2 5.3 3.8 7.7M12.2 12c2.5-1.2 4.9-2.5 7-4.3" />
    </>
  ),
};

export interface IconProps extends Omit<SVGProps<SVGSVGElement>, 'children'> {
  name: IconName;
  size?: number;
}

/** Hand-drawn inline SVG icon set (spec 034 FR-003). Decorative only. */
export function Icon({ name, size = 20, className = '', ...rest }: IconProps) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      data-icon={name}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`shrink-0 ${className}`.trim()}
      {...rest}
    >
      {paths[name]}
    </svg>
  );
}
