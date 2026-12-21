import { useEffect, useId, useRef } from 'react';

/**
 * In-app forward links put the page they came from here, so the header back button can step back
 * through history instead of pushing the parent again (which made system back loop between pages).
 */
export interface FromState {
  from?: string;
}

export function fromState(pathname: string): FromState {
  return { from: pathname };
}

const OVERLAY = 'dadeulOverlay';
const openOverlays = new Set<string>();

function topOverlay(): string | undefined {
  const state = window.history.state as Record<string, unknown> | null;
  const value = state?.[OVERLAY];
  return typeof value === 'string' ? value : undefined;
}

/**
 * Lets the system back button (Android back, browser back, iOS edge swipe in the browser) close a
 * sheet or dialog before it leaves the page, as Material's predictive back expects. Opening adds
 * one history entry at the same URL; system back pops it and calls `onClose`; closing from the UI
 * removes the entry again. Safe under StrictMode's double effects and for stacked overlays.
 */
export function useCloseOnBack(onClose: () => void) {
  const close = useRef(onClose);
  close.current = onClose;
  const marker = useId();

  useEffect(() => {
    openOverlays.add(marker);
    if (topOverlay() !== marker) {
      window.history.pushState({ ...(window.history.state ?? {}), [OVERLAY]: marker }, '');
    }
    const onPop = () => {
      if (topOverlay() !== marker) close.current();
    };
    window.addEventListener('popstate', onPop);
    return () => {
      openOverlays.delete(marker);
      window.removeEventListener('popstate', onPop);
      // Deferred so a StrictMode remount (same marker) keeps its entry.
      setTimeout(() => {
        if (!openOverlays.has(marker) && topOverlay() === marker) window.history.back();
      }, 0);
    };
  }, [marker]);
}

/**
 * Removes an open overlay's history entry before navigating away from inside it (joining a room,
 * leaving a room), so the overlay never lingers as a dead step in system back.
 */
export function popOverlay(): Promise<void> {
  if (!topOverlay()) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      window.removeEventListener('popstate', done);
      resolve();
    };
    window.addEventListener('popstate', done);
    window.history.back();
  });
}

let flash: { message: string; at: number } | null = null;
const FLASH_MS = 4000;

/**
 * One-shot message for the next screen, e.g. a toast after a change made on a child page. It
 * survives a remount of that screen (an auth refetch can briefly swap it out) for a few seconds.
 */
export function setFlash(message: string) {
  flash = { message, at: Date.now() };
}

export function takeFlash(): string | null {
  if (!flash || Date.now() - flash.at > FLASH_MS) {
    flash = null;
    return null;
  }
  return flash.message;
}

export function clearFlash() {
  flash = null;
}
