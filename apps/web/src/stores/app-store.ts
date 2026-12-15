import { create } from 'zustand';
import { bridge } from '../lib/bridge';

/** Client-only UI state. Server data lives in TanStack Query, not here. */
interface AppState {
  /** True when running inside the native shell (apps/mobile). */
  isNativeShell: boolean;
}

export const useAppStore = create<AppState>()(() => ({
  isNativeShell: bridge.isNative,
}));
