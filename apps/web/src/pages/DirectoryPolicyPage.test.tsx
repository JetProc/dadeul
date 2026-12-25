import { createHash } from 'node:crypto';
import { render as baseRender, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { MemoryRouter } from 'react-router';
import { PrivacyPage, SupportPage, TermsPage } from './DirectoryPolicyPage';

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
  // Only the privacy notice names the legal recipient and mail service.
  const content = container.textContent ?? '';
  const text =
    Page === PrivacyPage
      ? content.replace('OpenAI OpCo, LLC', '').replace('Amazon SES', '')
      : content;
  for (const term of forbidden) expect(text, term).not.toContain(term);
});

it('keeps the privacy disclosure about external AI processing', () => {
  render(<PrivacyPage />);
  expect(screen.getByText(/외부 AI 서비스에 전송합니다/)).toBeVisible();
  expect(screen.getByText(/표시 이름과 대화 내용/)).toBeVisible();
});

it('discloses cross-border AI guard processing with no retention', () => {
  render(<PrivacyPage />);
  const guard = screen.getByText(/시드니를 포함한 아시아태평양 지역/);
  expect(guard).toBeVisible();
  expect(screen.getByText(/검사 요청과 응답은 보관하지 않습니다/)).toBeVisible();
  for (const city of ['시드니', '서울', '도쿄', '오사카', '뭄바이', '싱가포르']) {
    expect(guard).toHaveTextContent(city);
  }
});

it.each([PrivacyPage, TermsPage])('publishes the effective date on %s', (Page) => {
  render(<Page />);
  expect(screen.getByText(/2026년 12월 28일/)).toBeVisible();
});

it('distinguishes reply retention from safety checks and explains refusal', () => {
  render(<PrivacyPage />);
  expect(screen.getByRole('heading', { name: 'OpenAI OpCo, LLC' })).toBeVisible();
  expect(screen.getByText(/호주 시드니의 Amazon SES/)).toHaveTextContent(
    '이메일 주소와 인증 메일 내용',
  );
  expect(screen.getByText(/오남용 감시 기록은 기본적으로 최대 30일/)).toHaveTextContent(
    '유해성 검사 요청과 결과는 보관하지 않습니다',
  );
  expect(screen.getByText(/국외 이전을 거부/)).toHaveTextContent('이용을 중단하고 탈퇴');
});

it('discloses the contract basis for overseas processing and storage', () => {
  render(<PrivacyPage />);
  const basis = screen.getByText(/개인정보 보호법 제28조의8 제1항 제3호/);
  expect(basis).toHaveTextContent('서비스 이용 계약을 체결하고 이행');
  expect(basis).toHaveTextContent('별도 동의를 받는 대신 이 처리방침에 공개');
});

it('limits withdrawal records for recovery and disputes to 30 days', () => {
  render(<PrivacyPage />);
  const record = screen.getByText(/탈퇴한 계정이/);
  expect(record).toHaveTextContent('분쟁에 대응');
  expect(record).toHaveTextContent(
    '계정 식별자를 일방향으로 변환한 값과 삭제 시각을 탈퇴일부터 30일간 보관한 뒤 파기합니다',
  );
});

it('tells what a backup restore deletes again and what may return', () => {
  render(<PrivacyPage />);
  expect(screen.getByText(/백업을 복구하면/).textContent).toBe(
    '운영 로그는 30일, 백업은 7일 보관합니다. 백업을 복구하면 탈퇴한 계정과 지우거나 바꾼 프로필 사진은 다시 삭제합니다. 그 밖에 백업 이후에 지운 내용은 되돌아올 수 있으며, 다시 지울 수 있습니다.',
  );
});

it('discloses the 8-day record that keeps deleted photos from returning', () => {
  render(<PrivacyPage />);
  const record = screen.getByText(/탈퇴로 삭제한 사진이/);
  expect(record).toHaveTextContent('지우거나 바꾼 프로필 사진');
  expect(record).toHaveTextContent(
    '사진 식별자를 일방향으로 변환한 값과 삭제 시각을 삭제일부터 8일간 보관한 뒤 파기합니다',
  );
});

it('discloses what the memory book keeps and how long, with seven categories', () => {
  render(<PrivacyPage />);
  const memory = screen.getByText(/기억장\(모인이 아는 나\)/);
  for (const name of [
    '시간과 일정',
    '먹는 것',
    '좋아하는 것',
    '챙길 날',
    '심부름과 집안일',
    '장소와 이동',
    '연락과 말투',
    '7가지',
    '200자 이내',
  ])
    expect(memory).toHaveTextContent(name);
  expect(memory).not.toHaveTextContent('건강');
  expect(screen.getByText(/기억은 본인이 지우거나 탈퇴할 때까지/)).toHaveTextContent(
    '메시지 작성 후 7일',
  );
  expect(screen.getByText(/비서의 방 접근을 확인하는 감사 기록/)).toHaveTextContent(
    '방에서 나가도 바로 삭제하지 않습니다',
  );
});

it('discloses sentences waiting for the owner and what stays after sending (spec 055)', () => {
  render(<PrivacyPage />);
  const stored = screen.getByText(/전하지 않는 항목의 이름을 저장합니다/);
  for (const fact of [
    '본인만 볼 수 있고',
    '확인하기 전에는 방이나 외부 AI 서비스에 보내지 않습니다',
    '본인이 확인했다는 표시를 방 메시지로 저장',
    '보낸 문장도 비서나 외부 AI 서비스에 전달하지 않습니다',
  ])
    expect(stored).toHaveTextContent(fact);
  const kept = screen.getByText(/본인의 확인을 기다리는 문장/);
  for (const fact of ['늦어도 1시간 뒤에 삭제', '백업에는 최대 7일', '문장 없이 최대 30일 보관'])
    expect(kept).toHaveTextContent(fact);
});

it.each([PrivacyPage, TermsPage, SupportPage])(
  'keeps the subpage title beside the back link on %s',
  (Page) => {
    render(<Page />);
    const title = screen.getByRole('heading', { level: 1 });
    expect(title.closest('header')).toContainElement(
      screen.getByRole('link', { name: '이전 화면으로' }),
    );
    expect(title).toHaveClass('text-headline', 'font-semibold');
  },
);

it('offers a back button and names the browser tab after the policy', () => {
  render(<TermsPage />);
  expect(screen.getByRole('link', { name: '이전 화면으로' })).toHaveAttribute('href', '/');
  expect(document.title).toBe('이용약관 – 다들');
});

it.each([
  ['privacy', PrivacyPage, 'e06664ada587523c60f7b93b4a82484bf0aeb6efe214e0926c28d155e024ebbf'],
  ['terms', TermsPage, '4145bca20a5b9470cbee970ee953ed305a23f20f4bcb7b4df5ced9b813de6a81'],
] as const)('preserves the published %s text and effective date', (page, Page, digest) => {
  const { container } = render(<Page />);
  const body = Array.from(
    container.querySelectorAll('main > div :is(h2, h3, p, li)'),
    (node) => node.textContent,
  );
  expect(
    Array.from(container.querySelectorAll('main > div a'), (link) => link.getAttribute('href')),
  ).toEqual(page === 'privacy' ? ['https://platform.openai.com/subprocessors/'] : []);
  expect(createHash('sha256').update(JSON.stringify(body)).digest('hex')).toBe(digest);
});
