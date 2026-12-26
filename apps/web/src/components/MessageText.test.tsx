import { render } from '@testing-library/react';
import { MentionNamesProvider, MessageText } from './MessageText';

const strong = (container: HTMLElement) =>
  [...container.querySelectorAll('strong')].map((s) => s.textContent);

it('highlights a whole member name with a space and nothing that is not a member (N1)', () => {
  const { container } = render(
    <MentionNamesProvider names={['QA 다라', 'QA 가나', '보리']}>
      <MessageText text="@QA 다라 토요일 괜찮아? @QA 다 는 이름이 아니고 @모두, @보리의 AI 그리고 a@b.c" />
    </MentionNamesProvider>,
  );
  expect(strong(container)).toEqual(['@QA 다라', '@모두', '@보리의 AI']);
  expect(container.textContent).toBe(
    '@QA 다라 토요일 괜찮아? @QA 다 는 이름이 아니고 @모두, @보리의 AI 그리고 a@b.c',
  );
});

it('marks mentions in my bubble by weight only, without an underline (N13)', () => {
  const { container } = render(
    <MentionNamesProvider names={['QA 다라']}>
      <MessageText text="@모두 @QA 다라 안녕" onBrand />
    </MentionNamesProvider>,
  );
  const marks = [...container.querySelectorAll('strong')];
  expect(marks.map((m) => m.textContent)).toEqual(['@모두', '@QA 다라']);
  for (const mark of marks) expect(mark.className).not.toMatch(/underline/);
});

it('keeps punctuation, balanced parentheses, mentions and the exact original message (059)', () => {
  const text = '@민지 (https://example.com/a(b)).\nHTTPS://example.org/@민지?q=one#two,! @모두';
  const { container } = render(
    <MentionNamesProvider names={['민지']}>
      <MessageText text={text} />
    </MentionNamesProvider>,
  );
  expect(container.textContent).toBe(text);
  expect(strong(container)).toEqual(['@민지', '@모두']);
  expect([...container.querySelectorAll('a')].map((a) => a.textContent)).toEqual([
    'https://example.com/a(b)',
    'HTTPS://example.org/@민지?q=one#two',
  ]);
});

it('leaves invalid, disguised and non-HTTPS candidates inert without retrying nested URLs (059)', () => {
  const text = [
    '//example.com',
    'http://a.test',
    'data:text/html,abc',
    'javascript:alert(1)',
    'file:///a',
    'dadeul://rooms/r',
    'https://bad.test:99999',
    'https:///bad.test',
    'https://name@host.test',
    'https://@host.test',
    'https://a.test\\fake',
    'https://a.test/"x"',
    '<https://a.test>',
    'https://a.test/\u202ex',
    'https://a.test/\u0001',
    'https://bad.test:wrong/(https://good.test)',
    'abchttps://a.test',
  ].join(' ');
  const { container } = render(<MessageText text={text} />);
  expect(container.textContent).toBe(text);
  expect(container.querySelector('a')).toBeNull();
});

it('compares parsed origins including the effective port (059)', () => {
  vi.stubGlobal('location', new URL('https://chat.test/rooms/1'));
  try {
    const { container } = render(
      <MessageText text="https://CHAT.test:443/qa https://chat.test/qa https://chat.test:444/qa" />,
    );
    expect([...container.querySelectorAll('a')].map((a) => a.textContent)).toEqual([
      'https://chat.test:444/qa',
    ]);
  } finally {
    vi.unstubAllGlobals();
  }
});

it.each([
  'https:/broken/(https://example.org)',
  'http://bad.test/(https://example.org)',
  'javascript:alert(https://example.org)',
  '//bad.test/(https://example.org)',
  '/relative/(https://example.org)',
])('keeps the entire invalid token %s inert and resumes after whitespace (059 FR-002)', (token) => {
  const text = `${token} 참고(https://example.net/a(b)).\nhttps://example.com/qa`;
  const { container } = render(<MessageText text={text} />);
  expect(container.textContent).toBe(text);
  expect([...container.querySelectorAll('a')].map((link) => link.textContent)).toEqual([
    'https://example.net/a(b)',
    'https://example.com/qa',
  ]);
});
