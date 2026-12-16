/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { compile } from 'tailwindcss';

// WCAG 2 relative luminance of an `rgb(r, g, b)` or `#rrggbb` color.
export function luminance(color: string): number {
  const channels = color.startsWith('#')
    ? [1, 3, 5].map((i) => Number.parseInt(color.slice(i, i + 2), 16))
    : color
        .match(/\d+(\.\d+)?/g)
        ?.slice(0, 3)
        .map(Number);
  if (channels?.length !== 3) throw new Error(`Unexpected color: ${color}`);
  const [r = 0, g = 0, b = 0] = channels.map((value) => {
    const c = value / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return ((light ?? 0) + 0.05) / ((dark ?? 0) + 0.05);
}

const appCss = () => readFileSync(`${import.meta.dirname}/../index.css`, 'utf8');

/** A color token from the app's `@theme` block, such as `brand-ink`. */
export function themeColor(name: string): string {
  const match = appCss().match(new RegExp(`--color-${name}:\\s*(#[0-9a-f]{6})`, 'i'));
  if (!match?.[1]) throw new Error(`No --color-${name} token`);
  return match[1];
}

/** Tailwind's output for the given elements' classes and their descendants'. */
export async function buildAppCss(...elements: Element[]): Promise<string> {
  const theme = readFileSync(
    `${import.meta.dirname}/../../node_modules/tailwindcss/theme.css`,
    'utf8',
  );
  const compiler = await compile(
    theme + appCss().replace('@import "tailwindcss";', '@tailwind utilities;'),
  );
  const classes = elements.flatMap((element) =>
    [element, ...element.querySelectorAll('[class]')].flatMap((e) =>
      (e.getAttribute('class') ?? '').split(/\s+/),
    ),
  );
  return compiler.build(classes);
}

// Vitest does not load CSS, so compile the app stylesheet (with Tailwind's default theme for
// spacing, weights and radii) for the rendered classes and apply it to the DOM.
export async function applyAppStyles(...elements: Element[]) {
  const style = document.createElement('style');
  style.textContent = await buildAppCss(...elements);
  document.head.append(style);
}

export function removeAppStyles() {
  for (const style of document.head.querySelectorAll('style')) style.remove();
}
