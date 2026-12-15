import { createBridgeClient } from '@dadeul/native-bridge';

/**
 * Native capabilities (push, secure storage, share, ...). Inside the native shell this talks to
 * the app; in a normal browser it falls back to web APIs or no-ops.
 */
export const bridge = createBridgeClient();
