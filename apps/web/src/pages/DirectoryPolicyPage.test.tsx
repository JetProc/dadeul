import { render as baseRender, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { MemoryRouter } from 'react-router';
import { PrivacyPage, TermsPage } from './DirectoryPolicyPage';

const render = (ui: ReactElement) => baseRender(<MemoryRouter>{ui}</MemoryRouter>);

const forbidden = [
  '대리인',
  'API',
  'MCP',
  'OAuth',
  '토큰',
  'URL',
  'JSON',
  '미인증',
  '확인 안 됨',
  'OpenAI',
  'AWS',
  'SES',
];

it.each([
  ['개인정보 처리방침', PrivacyPage],
  ['이용약관', TermsPage],
] as const)('%s has no developer terms or banned words (FR-008)', (title, Page) => {
  const { container } = render(<Page />);
  expect(screen.getByRole('heading', { name: title })).toBeVisible();
  expect(screen.getByRole('link', { name: 'official@dadeul.app' })).toHaveAttribute(
    'href',
    'mailto:official@dadeul.app',
  );
  expect(container.textContent).not.toContain('파라디');
  expect(container.textContent).not.toContain('고객지원');
  expect(container.querySelectorAll('footer a')).toHaveLength(1);
  expect(screen.getByText('궁금한 점은 아래 이메일로 문의해 주세요.')).toBeVisible();
  const text = container.textContent ?? '';
  for (const term of forbidden) expect(text, term).not.toContain(term);
});

it('keeps the privacy disclosure about external AI processing', () => {
  render(<PrivacyPage />);
  expect(screen.getByText(/외부 AI 서비스에 전송합니다/)).toBeVisible();
  expect(screen.getByText(/표시 이름과 대화 내용/)).toBeVisible();
});

it('discloses cross-border AI guard processing with no retention', () => {
  render(<PrivacyPage />);
  expect(screen.getByText(/시드니를 포함한 아시아태평양 지역/)).toBeVisible();
  expect(screen.getByText(/검사 요청과 응답은 보관하지 않습니다/)).toBeVisible();
  for (const city of ['시드니', '서울', '도쿄', '오사카', '뭄바이', '싱가포르']) {
    expect(screen.getByText(new RegExp(city))).toBeVisible();
  }
});

it.each([TermsPage, PrivacyPage])('links the contents to each policy heading', (Page) => {
  render(<Page />);
  const headings = screen.getAllByRole('heading', { level: 2 });
  const links = screen.getByRole('navigation', { name: '목차' }).querySelectorAll('a');
  expect(links.length).toBe(headings.length);
  headings.forEach((heading, index) => {
    expect(heading.id).toBeTruthy();
    expect(links[index]).toHaveAttribute('href', `#${heading.id}`);
    expect(links[index]).toHaveTextContent(heading.textContent ?? '');
  });
});

it('offers a back button and names the browser tab after the policy', () => {
  render(<TermsPage />);
  expect(screen.getByRole('link', { name: '이전 화면으로' })).toHaveAttribute('href', '/');
  expect(document.title).toBe('이용약관 – 다들');
});
