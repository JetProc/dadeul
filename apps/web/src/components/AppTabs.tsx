import { NavLink } from 'react-router';

const tabs = [
  ['/', '채팅', 'M3 4h18v13H9l-5 4v-4H3z'],
  ['/settings/agents', '내 AI 연결', 'M5 7h14v13H5z M12 3v4 M8 12h2 M14 12h2 M9 16h6'],
  ['/settings/account', '내 정보', 'M12 3a4 4 0 1 0 0 8a4 4 0 1 0 0-8 M4 21a8 8 0 0 1 16 0'],
] as const;

export function AppTabs() {
  return (
    <nav aria-label="주 메뉴" className="app-tabs">
      {tabs.map(([to, label, path]) => (
        <NavLink key={to} to={to} end>
          <svg
            aria-hidden="true"
            width="22"
            height="22"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinejoin="round"
          >
            <path d={path} />
          </svg>
          {label}
        </NavLink>
      ))}
    </nav>
  );
}
