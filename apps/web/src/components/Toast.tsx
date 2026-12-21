import { Check } from 'lucide-react';
import { type PointerEvent, useEffect, useRef, useState } from 'react';

export interface ToastProps {
  /** Message shown inside the floating pill. */
  message: string;
  /** Visual accent for the leading status mark. */
  tone?: 'neutral' | 'success';
  /** Auto-dismiss delay in milliseconds. */
  duration?: number;
  /** Called after the exit animation finishes. */
  onClose: () => void;
}

const EXIT_MS = 200;

/**
 * Native-style floating toast: spring slide-up entrance, smooth slide-down exit,
 * tap or swipe-down to dismiss, and auto-dismiss without shifting page layout.
 */
export function Toast({ message, tone = 'success', duration = 3000, onClose }: ToastProps) {
  const [closing, setClosing] = useState(false);
  const [paused, setPaused] = useState(false);
  const [dragY, setDragY] = useState(0);
  const startY = useRef<number | null>(null);
  const moved = useRef(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const startClose = () => setClosing(true);

  useEffect(() => {
    if (closing || paused) return;
    const timer = window.setTimeout(() => setClosing(true), duration);
    return () => window.clearTimeout(timer);
  }, [closing, paused, duration]);

  useEffect(() => {
    if (!closing) return;
    const timer = window.setTimeout(() => onCloseRef.current(), EXIT_MS);
    return () => window.clearTimeout(timer);
  }, [closing]);

  const handlePointerDown = (event: PointerEvent<HTMLButtonElement>) => {
    if (closing) return;
    startY.current = event.clientY;
    moved.current = false;
    setPaused(true);
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };

  const handlePointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    if (startY.current === null || closing) return;
    const delta = event.clientY - startY.current;
    if (Math.abs(delta) > 4) moved.current = true;
    // Allow downward swipe freely; resist upward pull like iOS spring physics.
    setDragY(delta > 0 ? delta : delta * 0.2);
  };

  const handlePointerUp = () => {
    if (startY.current === null) return;
    const shouldDismiss = !moved.current || dragY > 24;
    startY.current = null;
    setDragY(0);
    setPaused(false);
    if (shouldDismiss) startClose();
  };

  return (
    <div
      className="pointer-events-none fixed inset-x-0 bottom-[calc(max(env(safe-area-inset-bottom),8px)+74px)] z-50 flex justify-center px-4"
      role="status"
      aria-live="polite"
    >
      <button
        type="button"
        data-state={closing ? 'closing' : 'open'}
        style={dragY ? { transform: `translateY(${dragY}px)` } : undefined}
        onMouseEnter={() => setPaused(true)}
        onMouseLeave={() => {
          if (startY.current === null) setPaused(false);
        }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={() => {
          startY.current = null;
          setDragY(0);
          setPaused(false);
        }}
        onClick={(event) => {
          // Keyboard activation (Enter/Space) triggers click with detail === 0.
          if (event.detail === 0) startClose();
        }}
        className="native-toast pointer-events-auto"
      >
        {tone === 'success' && (
          <span
            aria-hidden="true"
            className="grid size-[18px] shrink-0 place-items-center rounded-full bg-[#34c759] text-[#1c1715]"
          >
            <Check size={12} strokeWidth={3} />
          </span>
        )}
        <span className="min-w-0 break-keep text-left">{message}</span>
      </button>
    </div>
  );
}
