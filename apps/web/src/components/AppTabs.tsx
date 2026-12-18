import { type CSSProperties, useLayoutEffect, useRef } from 'react';
import { Link, useLocation } from 'react-router';
import { Icon } from './Icon';

const tabs = [
  ['/', '채팅', 'chat'],
  ['/settings/agents', '내 AI', 'moin'],
  ['/settings/account', '내 정보', 'user'],
] as const;

const TAB_ICON_SIZE = 24;
const MOIN_ICON_SIZE = 30;

/** Felt-style Moin character for the middle tab: raspberry by default, cream on the pill. */
function MoinTabIcon({ selected = false }: { selected?: boolean }) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      width={MOIN_ICON_SIZE}
      height={MOIN_ICON_SIZE}
      viewBox="0 0 64 64"
      className={`shrink-0 felt-tab-moin${selected ? ' felt-tab-moin-selected' : ''}`}
    >
      <path
        className="felt-tab-moin-body"
        d="M11 37C6 30 7 21 13 16C18 12 25 12 32 17C39 12 47 13 52 18C59 24 59 34 53 40C48 46 40 47 33 43L27 49Q23 52 24 47L24 45C18 45 14 42 11 37Z"
      />
      <g className="felt-tab-moin-eyes">
        <circle cx="25.2" cy="31" r="3.4" />
        <circle cx="39.2" cy="31" r="3.4" />
      </g>
    </svg>
  );
}

function TabIcon({
  icon,
  selected = false,
}: {
  icon: (typeof tabs)[number][2];
  selected?: boolean;
}) {
  if (icon === 'moin') return <MoinTabIcon selected={selected} />;
  return <Icon name={icon} size={TAB_ICON_SIZE} />;
}

export function activeTabIndex(pathname: string): number {
  if (pathname.startsWith('/settings/agents')) return 1;
  if (pathname.startsWith('/settings/account')) return 2;
  return 0;
}

interface PillSpring {
  x: number;
  v: number;
  target: number;
  index: number;
  ready: boolean;
  animating: boolean;
  origin: 'center' | 'left center' | 'right center';
  sx: number;
  sy: number;
  raf: number;
}

const pillSpring: PillSpring = {
  x: 0,
  v: 0,
  target: 0,
  index: -1,
  ready: false,
  animating: false,
  origin: 'center',
  sx: 1,
  sy: 1,
  raf: 0,
};

/** Test helper: clears the shared pill spring so mounts start from a clean state. */
export function resetTabPillState() {
  cancelAnimationFrame(pillSpring.raf);
  pillSpring.x = 0;
  pillSpring.v = 0;
  pillSpring.target = 0;
  pillSpring.index = -1;
  pillSpring.ready = false;
  pillSpring.animating = false;
  pillSpring.origin = 'center';
  pillSpring.sx = 1;
  pillSpring.sy = 1;
  pillSpring.raf = 0;
}

const prefersReducedMotion = () =>
  typeof window !== 'undefined' &&
  !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/**
 * Clip box for the cream copy of the tab row: it mirrors the pill's actual transformed
 * shape (translation, directional stretch, height squash and rounded corners) so cream
 * glyphs appear only on raspberry and ink stays on cream at every animation frame.
 */
function pillClip(
  width: number,
  height: number,
  pillWidth: number,
  x: number,
  origin: PillSpring['origin'],
  sx: number,
  sy: number,
): string {
  const baseTop = height * 0.16;
  const baseHeight = height * 0.68;
  let left: number;
  let right: number;
  if (origin === 'left center') {
    left = x;
    right = x + pillWidth * sx;
  } else if (origin === 'right center') {
    right = x + pillWidth;
    left = right - pillWidth * sx;
  } else {
    left = x + pillWidth / 2 - (pillWidth * sx) / 2;
    right = left + pillWidth * sx;
  }
  const top = baseTop + baseHeight / 2 - (baseHeight * sy) / 2;
  const bottom = top + baseHeight * sy;
  const l = Math.max(0, Math.min(width, left));
  const r = Math.max(0, Math.min(width, right));
  const t = Math.max(0, Math.min(height, top));
  const b = Math.max(0, Math.min(height, bottom));
  return `inset(${t}px ${Math.max(0, width - r)}px ${Math.max(0, height - b)}px ${l}px round 9999px)`;
}

/**
 * Bottom three-tab bar with a sliding felt pill (spec 038 US3). The pill springs to the selected
 * tab, stretching along travel (up to 1.8x) and squashing in height before settling; reduced
 * motion jumps without springing. Cream glyphs are clipped to the pill's real animated bounds so
 * contrast stays above 4.5:1 on every frame.
 */
export function AppTabs() {
  const { pathname } = useLocation();
  const index = activeTabIndex(pathname);
  const trackRef = useRef<HTMLDivElement>(null);
  const pillRef = useRef<HTMLSpanElement>(null);
  const copyRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const track = trackRef.current;
    const pill = pillRef.current;
    const copy = copyRef.current;
    if (!track || !pill || !copy) return;

    const width = track.clientWidth || track.getBoundingClientRect().width || 320;
    const height = track.clientHeight || track.getBoundingClientRect().height || 68;
    const pillWidth = width * 0.24;
    const target = width * ((index + 0.5) / 3) - pillWidth / 2;
    const s = pillSpring;

    const updateClip = () => {
      copy.style.clipPath = pillClip(width, height, pillWidth, s.x, s.origin, s.sx, s.sy);
    };

    const settleAt = (x: number) => {
      pill.style.transform = `translate3d(${x}px, 0, 0)`;
      pill.style.transformOrigin = 'center';
      s.animating = false;
      s.origin = 'center';
      s.sx = 1;
      s.sy = 1;
      updateClip();
    };

    const startSpring = () => {
      // Apply the pill transform and its clipped cream copy from the same state before
      // scheduling the first frame, so a freshly mounted tab bar never paints the CSS
      // destination transform with the old clip (or vice versa).
      pill.style.transformOrigin = s.origin;
      pill.style.transform = `translate3d(${s.x}px, 0, 0) scale(${s.sx}, ${s.sy})`;
      updateClip();
      let last = performance.now();
      const step = (now: number) => {
        const dt = Math.min(0.032, Math.max(0.001, (now - last) / 1000));
        last = now;
        const stiffness = 180;
        const damping = 26;
        const accel = -stiffness * (s.x - s.target) - damping * s.v;
        s.v += accel * dt;
        s.x += s.v * dt;

        const speed = Math.abs(s.v);
        const stretch = 1 + Math.min(0.22, speed / 1800);
        const squash = 1 - Math.min(0.06, speed / 12000);
        s.sx = stretch;
        s.sy = squash;
        pill.style.transform = `translate3d(${s.x}px, 0, 0) scale(${stretch}, ${squash})`;
        updateClip();

        if (Math.abs(s.x - s.target) < 0.25 && speed < 6) {
          s.x = s.target;
          s.v = 0;
          settleAt(s.x);
          return;
        }
        s.raf = requestAnimationFrame(step);
      };
      s.raf = requestAnimationFrame(step);
    };

    cancelAnimationFrame(s.raf);

    // First mount, or returning to the same tab: place the pill without motion.
    if (!s.ready) {
      s.ready = true;
      s.index = index;
      s.x = target;
      s.v = 0;
      s.target = target;
      s.origin = 'center';
      s.sx = 1;
      s.sy = 1;
      settleAt(target);
      return;
    }

    if (s.index === index) {
      if (s.animating && !prefersReducedMotion()) {
        startSpring();
        return () => cancelAnimationFrame(s.raf);
      }
      s.x = target;
      s.v = 0;
      s.target = target;
      settleAt(target);
      return;
    }

    const fromIndex = s.index;
    s.index = index;
    s.target = target;

    if (prefersReducedMotion() || fromIndex === -1) {
      s.x = target;
      s.v = 0;
      settleAt(target);
      return;
    }

    s.origin = target > s.x ? 'left center' : target < s.x ? 'right center' : 'center';
    s.animating = true;
    startSpring();
    return () => cancelAnimationFrame(s.raf);
  }, [index]);

  useLayoutEffect(() => {
    const onResize = () => {
      const track = trackRef.current;
      const pill = pillRef.current;
      const copy = copyRef.current;
      if (!track || !pill || !copy) return;
      const width = track.clientWidth || track.getBoundingClientRect().width || 320;
      const height = track.clientHeight || track.getBoundingClientRect().height || 68;
      const pillWidth = width * 0.24;
      const target = width * ((index + 0.5) / 3) - pillWidth / 2;
      const s = pillSpring;
      cancelAnimationFrame(s.raf);
      s.x = target;
      s.v = 0;
      s.target = target;
      s.index = index;
      s.animating = false;
      s.origin = 'center';
      s.sx = 1;
      s.sy = 1;
      pill.style.transform = `translate3d(${target}px, 0, 0)`;
      pill.style.transformOrigin = 'center';
      copy.style.clipPath = pillClip(width, height, pillWidth, target, 'center', 1, 1);
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [index]);

  return (
    <nav
      aria-label="주 메뉴"
      className="mx-auto w-full max-w-[640px] shrink-0 px-3 pt-1 pb-[max(env(safe-area-inset-bottom),8px)]"
    >
      <div
        ref={trackRef}
        className="felt-tabbar felt-tab-track"
        style={{ '--tab-index': index } as CSSProperties}
      >
        <span ref={pillRef} aria-hidden="true" data-index={index} className="felt-tab-pill" />
        {tabs.map(([to, label, icon], i) => (
          <Link
            key={to}
            to={to}
            aria-label={label}
            aria-current={i === index ? 'page' : undefined}
            data-active={i === index ? 'true' : undefined}
            className="felt-tab"
          >
            <TabIcon icon={icon} />
          </Link>
        ))}
        <div ref={copyRef} aria-hidden="true" className="felt-tab-copy">
          {tabs.map(([to, , icon]) => (
            <span key={to} className="felt-tab-copy-item">
              <TabIcon icon={icon} selected />
            </span>
          ))}
        </div>
      </div>
    </nav>
  );
}
