import { readFileSync } from 'node:fs';

const css = readFileSync(`${import.meta.dirname}/../../app-shell.css`, 'utf8');

// Spec 051 SC-004: at 390px the seven items fit, so the list does not cut the last one.
it('lets the disclosure preview list grow with the screen instead of a fixed 30dvh', () => {
  expect(css).toContain('--disclosure-preview-max: max(30dvh, calc(100dvh - 400px));');
  expect(css).toMatch(
    /\.disclosure-preview-list \{\s*max-height: var\(--disclosure-preview-max\);\s*\}/,
  );
  expect(css).toContain('scroll-padding: calc(var(--disclosure-preview-max) + 96px) 0 96px;');
  expect(css).not.toContain('max-height: 30dvh;');
});
