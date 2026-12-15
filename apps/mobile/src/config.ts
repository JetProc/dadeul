/**
 * Web app URL the shell loads. Set EXPO_PUBLIC_WEB_URL (see .env.example).
 * TODO(M1): set the hosted production URL once it exists.
 */
export const WEB_URL = process.env.EXPO_PUBLIC_WEB_URL ?? 'http://localhost:5173';

/** Only pages from this origin may load in the WebView or call the bridge. */
export const WEB_ORIGIN = new URL(WEB_URL).origin;
