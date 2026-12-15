import { existsSync } from 'node:fs';

/** Load `.env` from the working directory if present (Node's built-in loader, no dotenv). */
export function loadDotEnv(path = '.env'): void {
  if (existsSync(path)) process.loadEnvFile(path);
}

/** Origins allowed for CORS and WebSocket connections. */
export function webOrigins(): string[] {
  return (process.env.WEB_ORIGINS ?? 'http://localhost:5173')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
}
