// dadeul.app/hello: the intro page and its email pre-signup (spec 025).
// No dependencies: node:http serves the static page and node:sqlite stores signups in a file of
// its own, never in the app's PostgreSQL. Emails and client addresses are never logged.
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const PUBLIC_DIR = fileURLToPath(new URL('../public/', import.meta.url));
const BODY_LIMIT = 2048;
const EMAIL_MAX = 254;
// Local part and domain with at least one dot; no spaces, no angle brackets or quotes.
const EMAIL_RE =
  /^[^\s@<>"',;:()[\]\\]{1,64}@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/;
// Settings, not code (spec 025): `operator` is the public nickname, `officer` the legal name shown
// only where the law needs it (privacy policy controller and officer), `contact` the inbox for
// questions and withdrawal. Collection stays closed until all three are set.
const POLICY_KEYS = ['operator', 'officer', 'contact'];
const RETENTION_MS = 365 * 24 * 60 * 60_000;

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.jpg': 'image/jpeg',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

const SECURITY_HEADERS = {
  'Content-Security-Policy':
    "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
};

/** Lower-cases and trims; returns null when the address is not acceptable. */
export function normalizeEmail(value) {
  if (typeof value !== 'string') return null;
  const email = value.trim().toLowerCase();
  if (email.length === 0 || email.length > EMAIL_MAX) return null;
  return EMAIL_RE.test(email) ? email : null;
}

/** Sliding-window counter kept in memory only; keys are never written anywhere. */
export function createLimiter({ limit, windowMs, now }) {
  const hits = new Map();
  return {
    take(key) {
      const t = now();
      const list = (hits.get(key) ?? []).filter((at) => t - at < windowMs);
      if (list.length >= limit) {
        hits.set(key, list);
        return false;
      }
      list.push(t);
      hits.set(key, list);
      if (hits.size > 10_000) {
        for (const [k, v] of hits) if (v.every((at) => t - at >= windowMs)) hits.delete(k);
      }
      return true;
    },
  };
}

export function openStore(path) {
  const db = new DatabaseSync(path);
  db.exec(`PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS signups (
      id INTEGER PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      consent_version TEXT NOT NULL,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL
    );`);
  const insert = db.prepare(
    'INSERT INTO signups (email, consent_version, created_at, expires_at) VALUES (?, ?, ?, ?) ON CONFLICT(email) DO NOTHING',
  );
  const count = db.prepare('SELECT COUNT(*) AS n FROM signups');
  const purge = db.prepare('DELETE FROM signups WHERE expires_at <= ?');
  const removeOne = db.prepare('DELETE FROM signups WHERE email = ?');
  const removeAll = db.prepare('DELETE FROM signups');
  return {
    /** Returns true when a new row was written, false for a repeat address. */
    add(email, consentVersion, atMs) {
      const created = new Date(atMs).toISOString();
      const expires = new Date(atMs + RETENTION_MS).toISOString();
      return insert.run(email, consentVersion, created, expires).changes === 1;
    },
    /** Deletes signups older than one year (spec 025 retention). Returns the number removed. */
    purgeExpired: (atMs) => Number(purge.run(new Date(atMs).toISOString()).changes),
    /** Withdrawal: deletes one address right away. */
    remove: (email) => Number(removeOne.run(email).changes),
    /** After the launch email goes out, every signup is deleted. */
    removeAll: () => Number(removeAll.run().changes),
    count: () => Number(count.get().n),
    close: () => db.close(),
  };
}

/** Policy values come from the environment; collection stays closed until all are set. */
export function readConfig(env) {
  const policy = Object.fromEntries(
    POLICY_KEYS.map((k) => [k, (env[`HELLO_POLICY_${k.toUpperCase()}`] ?? '').trim()]),
  );
  const complete = POLICY_KEYS.every((k) => policy[k].length > 0);
  return {
    open: env.HELLO_SIGNUP_OPEN === '1' && complete,
    policy: complete ? policy : null,
    consentVersion: (env.HELLO_CONSENT_VERSION ?? '').trim() || 'unset',
    publicOrigins: (env.HELLO_PUBLIC_ORIGIN ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    dbPath: env.HELLO_DB_PATH ?? './hello.db',
    trustProxy: env.HELLO_TRUST_PROXY === '1',
  };
}

function send(res, status, body, headers = {}) {
  const payload = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    'Content-Type':
      typeof body === 'object' && !Buffer.isBuffer(body)
        ? 'application/json; charset=utf-8'
        : 'text/plain; charset=utf-8',
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(payload);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const tooLarge = () => Object.assign(new Error('too_large'), { code: 'too_large' });
    if (Number(req.headers['content-length'] ?? 0) > BODY_LIMIT) return reject(tooLarge());
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size <= BODY_LIMIT) chunks.push(c);
    });
    req.on('end', () =>
      size > BODY_LIMIT ? reject(tooLarge()) : resolve(Buffer.concat(chunks).toString('utf8')),
    );
    req.on('error', reject);
  });
}

function clientKey(req, trustProxy) {
  if (trustProxy) {
    const xff = String(req.headers['x-forwarded-for'] ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (xff.length > 0) return xff[xff.length - 1];
  }
  return req.socket.remoteAddress ?? 'unknown';
}

async function serveStatic(res, rel, method) {
  const safe = normalize(rel).replace(/^(\.\.[/\\])+/, '');
  if (safe.includes('..')) return send(res, 404, 'not found');
  const file = join(PUBLIC_DIR, safe);
  if (!file.startsWith(PUBLIC_DIR)) return send(res, 404, 'not found');
  try {
    const data = await readFile(file);
    const type = TYPES[extname(file)] ?? 'application/octet-stream';
    res.writeHead(200, {
      ...SECURITY_HEADERS,
      'Content-Type': type,
      // Tiny files: always revalidate so a deploy shows up at once, with no file hashing step.
      'Cache-Control': 'no-cache',
    });
    res.end(method === 'HEAD' ? undefined : data);
  } catch {
    send(res, 404, 'not found');
  }
}

/**
 * Builds the request handler. `store` is injected so tests can fail writes on purpose.
 * @param {{ config: ReturnType<typeof readConfig>, store: ReturnType<typeof openStore>, now?: () => number, log?: (msg: string) => void }} deps
 */
export function createHandler({ config, store, now = Date.now, log = () => {} }) {
  const perClient = createLimiter({ limit: 5, windowMs: 10 * 60_000, now });
  const global = createLimiter({ limit: 300, windowMs: 60 * 60_000, now });

  async function signup(req, res) {
    if (!config.open) return send(res, 503, { error: 'not_open' });
    const origin = req.headers.origin;
    if (config.publicOrigins.length > 0 && !config.publicOrigins.includes(origin)) {
      return send(res, 403, { error: 'origin' });
    }
    if (!String(req.headers['content-type'] ?? '').startsWith('application/json')) {
      return send(res, 415, { error: 'content_type' });
    }
    if (!perClient.take(clientKey(req, config.trustProxy)) || !global.take('all')) {
      return send(res, 429, { error: 'rate_limited' }, { 'Retry-After': '600' });
    }
    let raw;
    try {
      raw = await readBody(req);
    } catch (err) {
      // Close the connection so an unread oversized body is not parsed as the next request.
      return send(
        res,
        err.code === 'too_large' ? 413 : 400,
        { error: 'body' },
        { Connection: 'close' },
      );
    }
    let body;
    try {
      body = JSON.parse(raw);
    } catch {
      return send(res, 400, { error: 'body' });
    }
    if (body === null || typeof body !== 'object') return send(res, 400, { error: 'body' });
    // Honeypot: bots fill every field. Answer as if it worked and keep nothing.
    if (typeof body.website === 'string' && body.website.length > 0)
      return send(res, 200, { ok: true });
    // Two separate required consents: collection and use (age 14 or older), and one launch email.
    if (body.consent !== true || body.notice !== true) return send(res, 400, { error: 'consent' });
    const email = normalizeEmail(body.email);
    if (!email) return send(res, 400, { error: 'email' });
    try {
      store.add(email, config.consentVersion, now());
    } catch (err) {
      log(`signup store failed: ${err?.code ?? err?.name ?? 'error'}`);
      return send(res, 500, { error: 'store' });
    }
    // Same answer for new and repeat addresses: the page never reveals who already signed up.
    return send(res, 200, { ok: true });
  }

  return async function handle(req, res) {
    const url = new URL(req.url ?? '/', 'http://hello.local');
    const path = url.pathname;
    try {
      if (path === '/hello/api/status' && req.method === 'GET') {
        return send(res, 200, { open: config.open, policy: config.open ? config.policy : null });
      }
      if (path === '/hello/api/signup') {
        if (req.method !== 'POST') return send(res, 405, { error: 'method' }, { Allow: 'POST' });
        return await signup(req, res);
      }
      if (path === '/hello/healthz') return send(res, 200, 'ok');
      if (req.method !== 'GET' && req.method !== 'HEAD')
        return send(res, 405, 'method not allowed');
      if (path === '/hello' || path === '/hello/')
        return serveStatic(res, 'index.html', req.method);
      if (path.startsWith('/hello/assets/')) {
        return serveStatic(res, path.slice('/hello/'.length), req.method);
      }
      return send(res, 404, 'not found');
    } catch (err) {
      log(`request failed: ${err?.name ?? 'error'}`);
      if (!res.headersSent) send(res, 500, { error: 'internal' });
    }
  };
}
