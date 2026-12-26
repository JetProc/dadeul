import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const root = import.meta.dirname;
const css = readFileSync(`${root}/index.css`, 'utf8');
const shellCss = readFileSync(`${root}/app-shell.css`, 'utf8');
const fonts = readFileSync(`${root}/fonts.css`, 'utf8');
const html = readFileSync(`${root}/../index.html`, 'utf8');
const helloCss = readFileSync(`${root}/../../hello/public/assets/hello.css`, 'utf8');

const token = (name: string) => {
  const match = css.match(new RegExp(`--${name}:\\s*([^;]+);`));
  if (!match?.[1]) throw new Error(`missing --${name}`);
  return match[1].trim().toLowerCase();
};

describe('stitched-felt design tokens (spec 038 US1.1, US1.5, US1.6)', () => {
  it('uses the cream felt palette, raspberry accent and light-mode surfaces only', () => {
    expect(token('color-bg')).toBe('#fcfaf7');
    expect(token('color-surface')).toBe('#ffffff');
    expect(token('color-ink')).toBe('#2b2320');
    expect(token('color-sub')).toBe('#5b4c44');
    expect(token('color-sub-chip')).toBe('#6a5a50');
    expect(token('color-line')).toBe('#e7dfd9');
    expect(token('color-stitch')).toBe('#8a7560');
    expect(token('color-fill')).toBe('#f6f2ef');
    expect(token('color-brand')).toBe('#b52462');
    expect(token('color-brand-ink')).toBe('#8f194c');
    expect(token('color-brand-soft')).toBe('#fceef4');
    expect(token('color-fact')).toBe('#3b5bdb');
    expect(token('color-guard')).toBe('#2f7d57');
    expect(token('color-absent')).toBe('#c9b69c');
    expect(token('color-ai-surface')).toBe('#f6f3ef');
    expect(token('color-ai-line')).toBe('#b7a389');
    expect(token('color-ai-accent')).toBe('#6b594b');
    expect(token('color-moin-cream')).toBe('#fff5e7');
    expect(token('color-moin-ink')).toBe('#361625');
    expect(token('color-danger')).toBe('#b3261e');
    expect(token('color-on-brand')).toBe('#ffffff');
    expect(token('color-stitch-cream')).toBe('#ffffff');
    expect(css).not.toMatch(/prefers-color-scheme:\s*dark|dark:/);
  });

  it('uses Noto Sans KR only (no handwriting font) and keeps inputs at 16px or more', () => {
    expect(token('font-title')).toContain('"noto sans kr"');
    expect(token('font-title')).not.toContain('gaegu');
    expect(token('font-sans')).toContain('"noto sans kr"');
    expect(token('text-title')).toBe('28px');
    expect(token('text-meta')).toBe('12px');
    expect(token('text-footnote')).toBe('13px');
    expect(token('text-headline')).toBe('17px');
    expect(css).toMatch(/input,\s*select,\s*textarea\s*\{\s*font-size:\s*16px;/);
    expect(fonts).not.toMatch(/Gaegu/i);
    expect(fonts).toMatch(/font-family: ["']Noto Sans KR["']/);
    expect(fonts).toMatch(/font-family: ["']Noto Sans KR["']/);
    expect(fonts).toContain('font-weight: 400');
    expect(fonts).toContain('font-weight: 600');
    expect(fonts).toMatch(/url\(\/fonts\/[^)]+\.woff2\)/);
    expect(fonts).not.toContain('fonts.googleapis.com');
    expect(fonts).not.toContain('fonts.gstatic.com');
    expect(html).not.toMatch(/fonts\.googleapis\.com|fonts\.gstatic\.com/);
  });

  it('scales room typography with the message body at larger root font sizes (#339 N10)', () => {
    expect(css).toMatch(/\.chat-room\s*\{\s*--text-headline: 1\.0625rem;/);
    expect(css).toMatch(/\.chat-room article\s*\{\s*--text-footnote: 0\.8125rem;/);
    expect(css).toMatch(/textarea:placeholder-shown\s*\{\s*min-height: 4\.5rem;/);
    expect(css).toMatch(/\.chat-room article time\s*\{\s*font-size: 0\.6875rem;/);
    expect(css).toMatch(/\.room-composer textarea\s*\{\s*font-size: max\(16px, 1rem\);/);
  });

  it('reserves room for three Korean glyphs beside the controls at 320px and 200%', () => {
    // The 240px field must fit two buttons and the first word of the placeholder.
    expect(css).toMatch(
      /@container \(width < 11\.5rem\)\s*\{\s*\.room-message-field > button\s*\{\s*width: max\(48px, 2\.25rem\);/,
    );
  });

  it('puts timestamps below bubbles when enlarged text leaves too little inline space', () => {
    expect(css).toMatch(/\.chat-room \.room-log\s*\{[^}]*container-type: inline-size;/);
    const narrow = css.split('@container (width < 12rem) {')[1]?.split('\n}')[0];
    expect(narrow).toMatch(/:has\(> \.felt-bubble-mine\)\s*\{\s*flex-direction: column-reverse;/);
    expect(narrow).toMatch(/:has\(> \.felt-bubble \+ time\)\s*\{\s*flex-direction: column;/);
  });

  it('defines generously rounded radii, spacing and spring motion tokens', () => {
    expect(token('radius-chip')).toBe('9999px');
    expect(token('radius-sm')).toBe('14px');
    expect(token('radius-md')).toBe('18px');
    expect(token('radius-bubble')).toBe('20px');
    expect(token('radius-card')).toBe('22px');
    expect(token('radius-input')).toBe('20px');
    expect(token('radius-sheet')).toBe('30px');
    expect(token('radius-full')).toBe('9999px');
    expect(token('spacing-xs')).toBe('4px');
    expect(token('spacing-lg')).toBe('16px');
    expect(token('spacing-xl')).toBe('24px');
    expect(token('spacing-shell')).toBe('640px');
    expect(token('duration-sheet-up')).toBe('190ms');
    expect(token('ease-sheet-up')).toBe('cubic-bezier(0.22, 1, 0.36, 1)');
    expect(token('ease-spring')).toBe('cubic-bezier(0.22, 1, 0.36, 1)');
    expect(token('duration-spinner')).toBe('800ms');
    expect(css).toMatch(/prefers-reduced-motion:\s*reduce/);
  });
});

describe('flat surfaces, stitching and motion', () => {
  it('uses a flat canvas and readable measure in the app', () => {
    // The Hello landing has its own reel design (spec 047); only the app canvas is flat here.
    expect(css).not.toMatch(/--felt-texture|feTurbulence|gradient\(/);
    expect(css).toContain('max-inline-size: 65ch');
    expect(token('radius-action')).toBe('12px');
    expect(css).not.toMatch(/url\(["']?https?:/);
    expect(helloCss).not.toMatch(/url\(["']?https?:/);
  });

  it('keeps stitching on the navigation and list separators', () => {
    expect(css).toMatch(/--stitch:\s*1\.5px dashed var\(--color-stitch\)/);
    expect(css).toMatch(/--stitch-cream:\s*1\.5px dashed var\(--color-stitch-cream\)/);
    expect(css).toMatch(/\.felt-tabbar::before[\s\S]*?border:\s*var\(--stitch\)/);
    expect(css).toMatch(/\.felt-tab-pill::before[\s\S]*?border:\s*var\(--stitch-cream\)/);
    expect(css).not.toMatch(/\.felt-(?:surface|card|control|chip|accordion|toast|swatch)::before/);
    expect(css).toMatch(/\.felt-input input:focus-visible[\s\S]*?outline:\s*none/);
    expect(css).toMatch(/\.chat-room \.felt-input\s*\{[\s\S]*?border-radius:\s*9999px/);
    expect(css).toMatch(/\.felt-tab-pill\s*\{[\s\S]*?top:\s*16%;[\s\S]*?bottom:\s*16%/);
    expect(css).not.toMatch(/#root::after/);
    expect(token('divider')).toBe('1px dashed #d9cec6');
    expect(css).toMatch(/\.felt-chip\s*\{[\s\S]*?border:\s*1\.5px solid/);
    expect(css).toMatch(/\.felt-list > \* \+ \*\s*\{[\s\S]*?border-top:\s*var\(--divider\)/);
    expect(css).toMatch(/\.felt-input\s*\{[\s\S]*?border:\s*2px solid/);
    expect(css).toMatch(
      /\.room-list-item \+ \.room-list-item\s*\{[^}]*border-top:\s*var\(--divider\)/,
    );
  });

  it('keeps the canvas clear and preserves focus and navigation affordances', () => {
    expect(css).not.toMatch(/--felt-vignette|--felt-top-light/);
    expect(css).toMatch(/\.felt-input input:focus-visible[\s\S]*?outline:\s*none/);
    expect(css).toMatch(/\.chat-room \.felt-input\s*\{[\s\S]*?border-radius:\s*9999px/);
    expect(css).toMatch(/\.felt-tab-pill\s*\{[\s\S]*?top:\s*16%;[\s\S]*?bottom:\s*16%/);
    expect(css).not.toMatch(/#root::after/);
    expect(css).toMatch(/\.font-title\s*\{[\s\S]*?font-family:\s*var\(--font-title\)/);
    expect(css).not.toMatch(/Gaegu/i);
    expect(css).toMatch(/\.tabular-nums\s*\{[\s\S]*?tabular-nums/);
    expect(shellCss).toMatch(/\.settings-shell/);
  });

  it('removes neumorphism, glass and blur from web, shell and hello styles', () => {
    for (const file of [css, shellCss, helloCss]) {
      expect(file).not.toMatch(/\bneu-/);
      expect(file).not.toMatch(/\bglass-/);
      expect(file).not.toMatch(/neu-shadow|glass-shadow|glass-blur/);
      expect(file).not.toMatch(/backdrop-filter/);
      expect(file).not.toMatch(/prefers-reduced-transparency/);
      expect(file).not.toMatch(/--glass-/);
    }
    expect(css).not.toMatch(
      /\.felt-(?:surface|control|input|chip|segmented|accordion|swatch)[^{]*\{[^}]*backdrop-filter/,
    );
  });

  it('uses calm subtle press motion with instant page switches and reduced-motion fades', () => {
    expect(css).toMatch(
      /\.felt-press:active:not\(:disabled\):not\(\[aria-disabled="true"\]\)\s*\{[\s\S]*?transform:\s*scale\(0\.98\)/,
    );
    expect(css).toMatch(/transition:\s*transform 220ms var\(--ease-spring\)/);
    expect(css).not.toMatch(/@keyframes felt-page-in/);
    expect(css).not.toMatch(/\.felt-screen\s*\{[\s\S]*?animation:/);
    expect(css).toMatch(/@keyframes felt-fade-in/);
    expect(css).toMatch(
      /prefers-reduced-motion:\s*reduce[\s\S]*?\.mention-sheet\[data-state="open"\]\s*\{[\s\S]*?felt-fade-in/,
    );
    expect(css).toMatch(
      /prefers-reduced-motion:\s*reduce[\s\S]*?:root \.felt-press:active:not\(:disabled\):not\(\[aria-disabled="true"\]\)[\s\S]*?transform:\s*none/,
    );
    expect(helloCss).toMatch(/prefers-reduced-motion:\s*reduce[\s\S]*?\.btn[\s\S]*?transition:/);
    expect(helloCss).toMatch(
      /prefers-reduced-motion:\s*reduce[\s\S]*?:root \.btn:active[\s\S]*?transform:\s*none/,
    );
  });
});
