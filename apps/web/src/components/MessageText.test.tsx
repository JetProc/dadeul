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
