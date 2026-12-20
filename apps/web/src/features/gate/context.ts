import { createContext, useContext } from 'react';

export interface AiGateState {
  /** `true` unless the server explicitly says the account gate is closed. */
  connected: boolean;
  /** True when a known gate could not be re-read, so writes are held closed. */
  refreshFailed: boolean;
  /** Read-only mode: no writes, but reads and safe actions remain available. */
  readOnly: boolean;
  canWrite: boolean;
  refresh: () => void;
  /** False for the default context used by standalone component tests. */
  provided: boolean;
}

export const writableAiGate: AiGateState = {
  connected: true,
  refreshFailed: false,
  readOnly: false,
  canWrite: true,
  refresh: () => {},
  provided: false,
};

export const AiGateContext = createContext<AiGateState>(writableAiGate);

export function useAiGate(): AiGateState {
  return useContext(AiGateContext);
}
