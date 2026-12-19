import app from '../app.json';

export function resolveWebUrl(
  development: boolean,
  devUrl: string | undefined,
  buildUrl: string | undefined,
): URL | undefined {
  const value = development ? (devUrl ?? 'http://localhost:5173') : buildUrl;
  if (!value) return undefined;
  try {
    const url = new URL(value);
    if (!url.hostname || url.username || url.password) return undefined;
    if (url.protocol === 'https:' || (development && url.protocol === 'http:')) return url;
  } catch {
    return undefined;
  }
}

const web = resolveWebUrl(
  __DEV__,
  process.env.EXPO_PUBLIC_WEB_URL,
  process.env.EXPO_PUBLIC_BUILD_WEB_URL ?? app.expo.extra.webUrl,
);

export const WEB_URL = web?.href;

/** Only pages from this origin may load in the WebView or call the bridge. */
export const WEB_ORIGIN = web?.origin;
