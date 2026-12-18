import { readFileSync } from 'node:fs';
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  FeltAccordion,
  FeltBadge,
  FeltCheckbox,
  FeltColorSwatch,
  FeltDivider,
  FeltInput,
  FeltMenu,
  FeltRadio,
  FeltSegment,
  FeltSelect,
  FeltSpinner,
  FeltToast,
} from './components/FeltControls';
import { Icon } from './components/Icon';
import { applyAppStyles, contrast, removeAppStyles, themeColor } from './test/app-styles';

const webCss = readFileSync(`${import.meta.dirname}/index.css`, 'utf8');
const helloCss = readFileSync(`${import.meta.dirname}/../../hello/public/assets/hello.css`, 'utf8');
const shellCss = readFileSync(`${import.meta.dirname}/app-shell.css`, 'utf8');

describe('shared felt control primitives (spec 038 US2)', () => {
  it('renders felt input, select, menu, accordion, divider, badge, toast and spinner', () => {
    const { container } = render(
      <>
        <FeltInput aria-label="이름" placeholder="이름" />
        <FeltSelect aria-label="길이" defaultValue="60">
          <option value="60">1시간</option>
        </FeltSelect>
        <FeltMenu role="menu" aria-label="메뉴">
          <button type="button" className="felt-menu-item">
            항목
          </button>
        </FeltMenu>
        <FeltAccordion>
          <summary>자세히</summary>
          <p>내용</p>
        </FeltAccordion>
        <FeltDivider />
        <FeltBadge tone="brand">연결됨</FeltBadge>
        <FeltToast role="status" tone="ink">
          저장했어요.
        </FeltToast>
        <FeltSpinner />
      </>,
    );
    expect(screen.getByLabelText('이름')).toHaveClass('felt-input', 'min-h-11', 'text-base');
    expect(screen.getByLabelText('길이')).toHaveClass('felt-input', 'appearance-none');
    expect(screen.getByRole('menu', { name: '메뉴' })).toHaveClass('felt-menu');
    expect(screen.getByText('자세히').closest('details')).toHaveClass('felt-accordion');
    expect(container.querySelector('hr')).toHaveClass('felt-divider');
    const badge = screen.getByText('연결됨');
    expect(badge).toHaveClass('felt-chip');
    expect(badge).toHaveAttribute('data-tone', 'brand');
    expect(screen.getByRole('status')).toHaveClass('felt-toast');
    expect(screen.getByRole('status')).toHaveAttribute('data-tone', 'ink');
    expect(container.querySelector('.spinner')).toHaveClass('felt-spinner');
  });

  it('keeps native checkbox, radio and segment semantics with felt state cues', () => {
    const toggle = vi.fn();
    const choose = vi.fn();
    render(
      <>
        <FeltCheckbox label="전체 열람 금지" checked={false} onChange={toggle} />
        <FeltRadio
          name="scope"
          value="full"
          label="전체 대화"
          description="켜면 모든 구성원에게 알림이 가요"
          checked
          onChange={choose}
        />
        <div className="felt-segmented">
          <FeltSegment
            name="time"
            value="availability"
            label="가능 여부만"
            checked
            onChange={choose}
          />
        </div>
      </>,
    );
    const checkbox = screen.getByRole('checkbox', { name: '전체 열람 금지' });
    fireEvent.click(checkbox);
    expect(toggle).toHaveBeenCalled();
    expect(checkbox.closest('label')?.querySelector('.felt-check')).not.toBeNull();
    const radio = screen.getByRole('radio', { name: '전체 대화' });
    expect(radio).toBeChecked();
    expect(radio.closest('label')).toHaveClass('felt-radio-row');
    expect(radio.closest('label')?.querySelector('.felt-radio-dot')).not.toBeNull();
    const segment = screen.getByRole('radio', { name: '가능 여부만' });
    expect(segment.closest('label')?.querySelector('.felt-segment')).toHaveAttribute(
      'data-selected',
      'true',
    );
    expect(
      segment.closest('label')?.querySelector('.felt-segment svg[data-icon="check"]'),
    ).not.toBeNull();
  });

  it('renders a felt color swatch with pressed state', () => {
    const pick = vi.fn();
    render(<FeltColorSwatch color="#92C690" label="민트" selected onClick={pick} />);
    const button = screen.getByRole('button', { name: '민트' });
    expect(button).toHaveClass('felt-swatch', 'felt-press', 'size-11');
    expect(button).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(button);
    expect(pick).toHaveBeenCalled();
  });
});

afterEach(removeAppStyles);

describe('felt CSS rules (spec 038 US1.2–US1.6, US2.1–US2.8)', () => {
  it('gives surfaces subtle felt fiber texture and soft diffused shadows with stitching only on the tab bar', () => {
    expect(webCss).toContain('feTurbulence');
    expect(webCss).toContain('data:image/svg+xml');
    expect(webCss).toMatch(/--felt-texture:\s*url\("data:image\/svg\+xml,/);
    expect(webCss).not.toMatch(/\.felt-surface::before/);
    expect(webCss).toMatch(/\.felt-tabbar::before[\s\S]*?border:\s*var\(--stitch\)/);
    expect(webCss).toMatch(/--stitch:\s*1\.5px dashed var\(--color-stitch\)/);
    expect(webCss).toMatch(/\.felt-chip\s*\{[\s\S]*?border:\s*1\.5px solid/);
    expect(webCss).not.toMatch(
      /\.felt-(?:surface|control|card|accordion|chip|toast|swatch)::before/,
    );
    expect(webCss).toMatch(/\.felt-list > \* \+ \*\s*\{[\s\S]*?border-top:\s*1\.5px solid/);
    expect(webCss).toMatch(/--felt-top-light:\s*linear-gradient\(180deg/);
    expect(webCss).toMatch(/--felt-vignette:\s*radial-gradient\(/);
    expect(webCss).toMatch(/box-shadow:\s*var\(--shadow-felt\)/);
    expect(helloCss).toMatch(/--felt-texture:\s*url\("data:image\/svg\+xml,/);
    expect(helloCss).toContain('feTurbulence');
    expect(helloCss).not.toMatch(/dashed/);
  });

  it('styles primary and secondary felt buttons with cream or ink stitching and pressed squash', () => {
    expect(webCss).toMatch(
      /\.felt-brand,\s*\.felt-primary\s*\{[\s\S]*?background-color:\s*var\(--color-brand\)/,
    );
    expect(webCss).toMatch(
      /\.felt-brand,\s*\.felt-primary\s*\{[\s\S]*?border:\s*2px solid rgb\(143 25 76/,
    );
    expect(webCss).toMatch(/\.felt-control\s*\{[\s\S]*?border:\s*2px solid rgb\(138 117 96/);
    expect(webCss).toMatch(
      /\.felt-press:active:not\(:disabled\):not\(\[aria-disabled="true"\]\)\s*\{[\s\S]*?transform:\s*scale\(1\.02,\s*0\.97\)/,
    );
    expect(webCss).toMatch(/transition:\s*transform 220ms var\(--ease-spring\)/);
    expect(webCss).toMatch(
      /\.felt-brand:disabled,[\s\S]*?opacity:\s*1;[\s\S]*?background-color:\s*var\(--color-fill\);[\s\S]*?color:\s*var\(--color-sub\);[\s\S]*?box-shadow:\s*none/,
    );
    expect(helloCss).toMatch(/\.top-cta,\s*\.btn,[\s\S]*?border-radius:\s*9999px/);
    expect(helloCss).toMatch(/scale\(1\.02,\s*0\.97\)/);
  });

  it('lifts focused felt inputs with accent stitching and keeps 16px fields', () => {
    expect(webCss).toMatch(/\.felt-input\s*\{[\s\S]*?border:\s*2px solid rgb\(138 117 96/);
    expect(webCss).toMatch(
      /\.felt-input:focus,\s*\.felt-input:focus-within\s*\{[\s\S]*?border-color:\s*var\(--color-brand\)/,
    );
    expect(webCss).toMatch(
      /\.felt-input:focus,\s*\.felt-input:focus-within\s*\{[\s\S]*?transform:\s*translateY\(-1px\)/,
    );
    expect(webCss).toMatch(
      /\.felt-input:focus,\s*\.felt-input:focus-within\s*\{[\s\S]*?var\(--shadow-felt-lift\)/,
    );
    expect(webCss).toMatch(
      /\.felt-input:focus,\s*\.felt-input:focus-within\s*\{[\s\S]*?0 0 0 3px var\(--color-brand\)/,
    );
    expect(helloCss).toMatch(/\.field input\s*\{[\s\S]*?border:\s*2px solid rgb\(138 117 96/);
    expect(helloCss).toMatch(/\.field input:focus\s*\{[\s\S]*?border-color:\s*var\(--brand\)/);
    expect(webCss).toMatch(/input,\s*select,\s*textarea\s*\{\s*font-size:\s*16px;/);
  });

  it('shows selected states with colour, stitching and icons rather than shadow alone', () => {
    expect(webCss).toMatch(
      /\.felt-control\[aria-pressed="true"\],[\s\S]*?background-color:\s*var\(--color-brand-soft\)/,
    );
    expect(webCss).toMatch(
      /\.felt-segment\[data-selected="true"\]\s*\{[\s\S]*?border-color:\s*var\(--color-brand\)/,
    );
    expect(webCss).toMatch(
      /\.felt-chip\[data-selected="true"\],[\s\S]*?background-color:\s*var\(--color-brand-soft\)/,
    );
    expect(webCss).toMatch(
      /\.peer:checked \+ \.felt-check\s*\{[\s\S]*?background-color:\s*var\(--color-brand\)/,
    );
    expect(webCss).toMatch(
      /\.peer:checked \+ \.felt-radio-dot::after\s*\{[\s\S]*?background:\s*var\(--color-brand\)/,
    );
    expect(webCss).toMatch(
      /\.felt-swatch\[aria-pressed="true"\]\s*\{[\s\S]*?outline:\s*3px solid var\(--color-brand-ink\)/,
    );
  });

  it('uses opaque felt floating layers without glass or blur', () => {
    expect(webCss).toMatch(/\.felt-menu\s*\{/);
    expect(webCss).toMatch(/\.felt-sheet\s*\{[\s\S]*?background-color:\s*var\(--color-surface\)/);
    expect(webCss).toMatch(
      /\.felt-toast\[data-tone="ink"\]\s*\{[\s\S]*?background-color:\s*var\(--color-ink\)/,
    );
    for (const css of [webCss, shellCss, helloCss]) {
      expect(css).not.toMatch(/backdrop-filter/);
      expect(css).not.toMatch(/prefers-reduced-transparency/);
      expect(css).not.toMatch(/\bneu-/);
      expect(css).not.toMatch(/\bglass-/);
    }
  });

  it('uses reduced-motion fades and disables press transforms and tab-pill transitions', () => {
    expect(webCss).toMatch(/@keyframes felt-fade-in/);
    expect(webCss).toMatch(
      /prefers-reduced-motion:\s*reduce[\s\S]*?\.mention-sheet\[open\]\s*\{[\s\S]*?felt-fade-in/,
    );
    expect(webCss).toMatch(
      /prefers-reduced-motion:\s*reduce[\s\S]*?:root \.felt-press:active:not\(:disabled\):not\(\[aria-disabled="true"\]\)[\s\S]*?transform:\s*none/,
    );
    expect(webCss).toMatch(
      /prefers-reduced-motion:\s*reduce[\s\S]*?\.felt-tab-pill\s*\{[\s\S]*?transition:\s*none/,
    );
    expect(helloCss).toMatch(/prefers-reduced-motion:\s*reduce[\s\S]*?\.btn,[\s\S]*?transition:/);
    expect(helloCss).toMatch(
      /prefers-reduced-motion:\s*reduce[\s\S]*?:root \.btn:active[\s\S]*?transform:\s*none/,
    );
  });

  it('does not override positioning utilities with shared felt decorators', () => {
    expect(webCss).not.toMatch(/\.felt-menu[^{]*\{[^}]*position:\s*relative/);
    expect(webCss).not.toMatch(/\.felt-strip[^{]*\{[^}]*position:\s*relative/);
    expect(shellCss).not.toMatch(/\.settings-shell[^{]*\{[^}]*position:\s*relative/);
  });

  it('keeps disabled controls at 4.5:1 or more with a clear non-shadow state', async () => {
    expect(webCss).toMatch(/\.felt-press:disabled,[\s\S]*?opacity:\s*1;/);
    expect(webCss).toMatch(/\.peer:disabled \+ \.felt-check,[\s\S]*?border-style:\s*solid/);
    expect(helloCss).toMatch(
      /\.check input:disabled,[\s\S]*?opacity:\s*1;[\s\S]*?background-color:\s*var\(--fill\)/,
    );
    const { container } = render(
      <button type="button" className="felt-brand felt-press" disabled>
        보내기
      </button>,
    );
    const button = container.querySelector('button') as HTMLElement;
    await applyAppStyles(button);
    const style = getComputedStyle(button);
    expect(style.opacity).toBe('1');
    expect(contrast(style.color, style.backgroundColor)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(themeColor('sub'), themeColor('fill'))).toBeGreaterThanOrEqual(4.5);
  });

  it('keeps text contrast at 4.5:1 or more on felt surfaces and brand fills', () => {
    const bg = themeColor('bg');
    expect(contrast(themeColor('ink'), bg)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(themeColor('sub'), bg)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(themeColor('sub-chip'), bg)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(themeColor('ink'), themeColor('surface'))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(themeColor('sub-chip'), themeColor('fill'))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(themeColor('brand-ink'), themeColor('brand-soft'))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(themeColor('on-brand'), themeColor('brand'))).toBeGreaterThanOrEqual(4.5);
    expect(themeColor('on-brand')).toBe('#fbf3e2');
    expect(contrast(themeColor('guard-chip'), themeColor('guard-soft'))).toBeGreaterThanOrEqual(
      4.5,
    );
    expect(contrast(themeColor('fact'), themeColor('fact-soft'))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(themeColor('ink'), themeColor('ai-surface'))).toBeGreaterThanOrEqual(4.5);
  });
});

describe('felt icon set', () => {
  it('draws rounded line icons with round caps and currentColor', () => {
    const { container } = render(<Icon name="chat" size={22} />);
    const svg = container.querySelector('svg');
    expect(svg).toHaveAttribute('stroke-linecap', 'round');
    expect(svg).toHaveAttribute('stroke-linejoin', 'round');
    expect(svg).toHaveAttribute('stroke', 'currentColor');
    expect(svg).toHaveAttribute('aria-hidden', 'true');
  });
});
