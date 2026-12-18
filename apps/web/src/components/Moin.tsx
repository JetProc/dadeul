import { useEffect, useId, useRef } from 'react';

const seeds = [3, 11, 19, 31];
export const moinHandoffEvent = 'dadeul:mention-handoff';

export type MoinVariant = 'mark' | 'bare' | 'avatar';

export interface MoinProps {
  /** `mark` = raspberry rounded square (home), `bare` = cream sketch (chat header), `avatar` = circle. */
  variant?: MoinVariant;
  size?: number;
}

export function Moin({ variant = 'mark', size = 36 }: MoinProps) {
  const filter = useId();
  const art = useRef<SVGSVGElement>(null);
  const bounce = useRef(-Infinity);
  useEffect(() => {
    const svg = art.current;
    if (!svg) return;
    const body = svg.querySelector<SVGGElement>('.moin-body');
    const eyes = svg.querySelector<SVGGElement>('.moin-eyes');
    const grain = svg.querySelector('feTurbulence');
    if (!body || !eyes || !grain) return;
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (!reduced) return;
    const offset = Math.random() * 670;
    let nextBlink = performance.now() + 2400 + offset,
      blink = -Infinity,
      second = false,
      surprise = -Infinity,
      frame = -1,
      raf = 0;
    function draw(time: number) {
      const index = Math.floor(((time + offset) * 6) / 1000) % 4;
      if (index !== frame) {
        grain?.setAttribute('seed', String(seeds[index]));
        frame = index;
      }
      if (time >= nextBlink) {
        blink = time;
        second = !second && Math.random() < 0.18;
        nextBlink = time + (second ? 255 : 2500 + Math.random() * 3700);
      }
      const age = time - bounce.current;
      const spring = age < 1000 ? 0.1 * Math.exp(-age / 145) * Math.sin(age / 42) : 0;
      const width = 1 + 0.022 * (1 + Math.sin((time + offset) / 620)) + spring;
      if (body) body.style.transform = 'scale(' + width + ',' + 1 / width + ')';
      if (eyes)
        eyes.style.transform =
          time - surprise < 760 ? 'scale(1.48)' : time - blink < 110 ? 'scaleY(.12)' : 'none';
      raf = requestAnimationFrame(draw);
    }
    function sync() {
      cancelAnimationFrame(raf);
      body?.style.removeProperty('transform');
      eyes?.style.removeProperty('transform');
      grain?.setAttribute('seed', '3');
      frame = -1;
      if (!reduced?.matches && !document.hidden) raf = requestAnimationFrame(draw);
    }
    const reactToHandoff = () => {
      surprise = performance.now();
    };
    window.addEventListener(moinHandoffEvent, reactToHandoff);
    reduced.addEventListener('change', sync);
    document.addEventListener('visibilitychange', sync);
    sync();
    return () => {
      cancelAnimationFrame(raf);
      reduced.removeEventListener('change', sync);
      document.removeEventListener('visibilitychange', sync);
      window.removeEventListener(moinHandoffEvent, reactToHandoff);
    };
  }, []);
  return (
    <button
      type="button"
      aria-label="모인 톡 건드리기"
      onClick={() => {
        bounce.current = performance.now();
      }}
      className="felt-control felt-round felt-press grid size-11 shrink-0 place-items-center focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-ink"
    >
      <svg ref={art} aria-hidden="true" width={size} height={size} viewBox="0 0 64 64">
        <defs>
          <filter id={filter}>
            <feTurbulence
              type="fractalNoise"
              baseFrequency=".09"
              numOctaves="2"
              seed="3"
              result="grain"
            />
            <feDisplacementMap
              in="SourceGraphic"
              in2="grain"
              scale="2"
              xChannelSelector="R"
              yChannelSelector="G"
            />
          </filter>
        </defs>
        {variant === 'mark' ? <rect width="64" height="64" rx="18" fill="#B52462" /> : null}
        {variant === 'avatar' ? <circle cx="32" cy="32" r="31" fill="#B52462" /> : null}
        <g
          className="moin-body"
          style={{ transformBox: 'fill-box', transformOrigin: 'center bottom' }}
        >
          <path
            filter={'url(#' + filter + ')'}
            fill="#FFF5E7"
            stroke="#361625"
            strokeWidth={variant === 'bare' ? 2.4 : 1.9}
            strokeLinejoin="round"
            d="M11 37C6 30 7 21 13 16C18 12 25 12 32 17C39 12 47 13 52 18C59 24 59 34 53 40C48 46 40 47 33 43L27 49Q23 52 24 47L24 45C18 45 14 42 11 37Z"
          />
          <g
            className="moin-eyes"
            fill="#361625"
            style={{ transformBox: 'fill-box', transformOrigin: 'center' }}
          >
            <circle cx="25.2" cy="31" r="3.2" />
            <circle cx="39.2" cy="31" r="3.2" />
          </g>
        </g>
      </svg>
    </button>
  );
}
