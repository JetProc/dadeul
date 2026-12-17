// Spec 025 acceptance tests. Fictional addresses only (example.com), in-memory or temp databases.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, beforeEach, describe, test } from 'node:test';
import {
  createHandler,
  createLimiter,
  normalizeEmail,
  openStore,
  readConfig,
} from '../src/app.mjs';

const ORIGIN = 'https://dadeul.app';
const OPEN_ENV = {
  HELLO_SIGNUP_OPEN: '1',
  HELLO_POLICY_OPERATOR: '테스트운영',
  HELLO_POLICY_OFFICER: '홍길동',
  HELLO_POLICY_CONTACT: 'contact@example.com',
  HELLO_CONSENT_VERSION: 'test-v1',
  HELLO_PUBLIC_ORIGIN: ORIGIN,
  HELLO_TRUST_PROXY: '1',
};

async function start(env, { store, now, log } = {}) {
  const config = readConfig(env);
  const db = store ?? openStore(':memory:');
  const server = createServer(createHandler({ config, store: db, now, log }));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  return { base, db, close: () => new Promise((r) => server.close(r)) };
}

function post(base, body, { ip = '203.0.113.1', origin = ORIGIN, type = 'application/json' } = {}) {
  return fetch(`${base}/hello/api/signup`, {
    method: 'POST',
    headers: { 'Content-Type': type, Origin: origin, 'X-Forwarded-For': ip },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

const valid = (email = 'tester@example.com') => ({
  email,
  consent: true,
  notice: true,
  website: '',
});

describe('normalizeEmail', () => {
  test('trims and lower-cases', () =>
    assert.equal(normalizeEmail('  Tester@Example.COM '), 'tester@example.com'));
  test('rejects bad shapes', () => {
    for (const bad of ['', 'a', 'a@b', 'a b@example.com', '<a>@example.com', 'a@-x.com', null, 3]) {
      assert.equal(normalizeEmail(bad), null, String(bad));
    }
  });
  test('rejects over 254 characters', () => {
    assert.equal(normalizeEmail(`${'a'.repeat(60)}@${'b'.repeat(190)}.com`), null);
  });
});

describe('page (US1)', () => {
  let app;
  before(async () => (app = await start({})));
  after(() => app.close());

  test('GET /hello serves the page with security headers', async () => {
    const res = await fetch(`${app.base}/hello`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /text\/html/);
    assert.match(res.headers.get('content-security-policy'), /default-src 'self'/);
    assert.equal(res.headers.get('x-frame-options'), 'DENY');
    const html = await res.text();
    assert.ok(html.includes('AI가 들어간 채팅방은 대개, 그 서비스가 정한 비서 하나만 쓸 수 있죠.'));
    assert.ok(html.includes('민수의 AI와 지수의 AI가 같은 방에서 준비물을 나눠 맡아요'));
    assert.ok(html.includes('부모님의 부탁을 내 AI가 내 맥락으로 기억해요'));
    assert.ok(html.includes('잊고 있던 영상 링크를 친구의 AI가 찾아 줘요'));
    assert.ok(html.includes('우리가 갔던 식당을 각자의 AI가 함께 기억해요'));
    assert.ok(html.includes('각자의 AI가 모이는 방, 가장 먼저 초대할게요.'));
    assert.match(html, /각자 쓰던 AI와/);
    assert.match(html, /준비 중인 대화 예시/);
    for (const tab of ['여행방', '가족방', '친구방', '커플방']) assert.match(html, new RegExp(tab));
    const rooms = Array.from(html.matchAll(/data-room="([^"]+)"/g), (match) => match[1]);
    assert.deepEqual(rooms, ['trip', 'family', 'friends', 'couple']);
    assert.ok(html.indexOf('data-room="couple"') < html.indexOf('<form id="signup"'));
    assert.equal((html.match(/type="email"/g) ?? []).length, 1);
    assert.equal((html.match(/type="checkbox"/g) ?? []).length, 2);
    assert.doesNotMatch(html, /href="#signup"/);
    // Independent page: no app bundle, no API, no third-party hosts.
    assert.doesNotMatch(html, /\/api\/|\/assets\/index-|https?:\/\/(?!dadeul)/);
  });

  test('serves assets and refuses traversal', async () => {
    assert.equal((await fetch(`${app.base}/hello/assets/hello.js`)).status, 200);
    assert.equal((await fetch(`${app.base}/hello/assets/../../src/app.mjs`)).status, 404);
    assert.equal((await fetch(`${app.base}/hello/assets/%2e%2e/%2e%2e/package.json`)).status, 404);
    assert.equal((await fetch(`${app.base}/other`)).status, 404);
  });

  test('serves the six official assistant portraits used by the hero and example rooms', async () => {
    const html = await (await fetch(`${app.base}/hello`)).text();
    const js = await (await fetch(`${app.base}/hello/assets/hello.js`)).text();
    for (const key of ['pickle', 'duet', 'muse'])
      assert.ok(html.includes(`/hello/assets/${key}.jpg`));
    for (const key of ['pickle', 'muse', 'kanana', 'dots', 'adot'])
      assert.ok(js.includes(`ai: '${key}'`));
    for (const key of ['pickle', 'duet', 'muse', 'kanana', 'dots', 'adot']) {
      const response = await fetch(`${app.base}/hello/assets/${key}.jpg`);
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('content-type'), 'image/jpeg');
    }
  });

  test('preview script holds the four example rooms with the two-assistant trip first', () => {
    const js = readFileSync(new URL('../public/assets/hello.js', import.meta.url), 'utf8');
    assert.match(js, /우리 내일 뭐 챙겨 가면 돼\?/);
    assert.match(js, /민수가 보조배터리를 챙긴대요\. 멀티탭도 필요할까요\?/);
    assert.match(js, /그럼 멀티탭은 지수가 챙길게요\./);
    assert.match(js, /집에 올 때 우유랑 계란 좀 사 와/);
    assert.match(js, /지난주에 공유한 영상이에요/);
    assert.match(js, /지난달 성수동 식당이에요/);
    assert.ok(js.indexOf('trip:') < js.indexOf('family:'));
  });
});

describe('closed until configured (US4)', () => {
  test('missing policy keeps it closed and stores nothing', async () => {
    const env = { ...OPEN_ENV, HELLO_POLICY_OFFICER: '' };
    const app = await start(env);
    const status = await (await fetch(`${app.base}/hello/api/status`)).json();
    assert.deepEqual(status, { open: false, policy: null });
    assert.equal((await post(app.base, valid())).status, 503);
    assert.equal(app.db.count(), 0);
    await app.close();
  });

  test('flag off keeps it closed', async () => {
    const app = await start({ ...OPEN_ENV, HELLO_SIGNUP_OPEN: '0' });
    assert.equal((await post(app.base, valid())).status, 503);
    assert.equal(app.db.count(), 0);
    await app.close();
  });

  test('open status returns the configured policy', async () => {
    const app = await start(OPEN_ENV);
    const status = await (await fetch(`${app.base}/hello/api/status`)).json();
    assert.deepEqual(status, {
      open: true,
      policy: { operator: '테스트운영', officer: '홍길동', contact: 'contact@example.com' },
    });
    await app.close();
  });
});

describe('signup (US2, US3)', () => {
  let app;
  let logs;
  beforeEach(async () => {
    if (app) await app.close();
    logs = [];
    app = await start(OPEN_ENV, { log: (m) => logs.push(m) });
  });
  after(() => app.close());

  test('stores after a valid request and answers ok', async () => {
    const res = await post(app.base, valid('  New.Tester@Example.com '));
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ok: true });
    assert.equal(app.db.count(), 1);
  });

  test('duplicate address keeps one row and gets the same answer', async () => {
    assert.equal((await post(app.base, valid('dup@example.com'))).status, 200);
    const again = await post(app.base, valid('DUP@example.com '), { ip: '203.0.113.2' });
    assert.equal(again.status, 200);
    assert.deepEqual(await again.json(), { ok: true });
    assert.equal(app.db.count(), 1);
  });

  test('both consents are required', async () => {
    for (const body of [
      { email: 'a@example.com', consent: true },
      { email: 'a@example.com', notice: true },
      { email: 'a@example.com', consent: 'true', notice: true },
    ]) {
      const res = await post(app.base, body, {
        ip: `198.51.100.${Math.floor(Math.random() * 200)}`,
      });
      assert.equal(res.status, 400);
      assert.deepEqual(await res.json(), { error: 'consent' });
    }
    assert.equal(app.db.count(), 0);
  });

  test('bad email is 400', async () => {
    const res = await post(app.base, valid('not-an-email'));
    assert.equal(res.status, 400);
    assert.deepEqual(await res.json(), { error: 'email' });
  });

  test('honeypot answers ok but stores nothing', async () => {
    const res = await post(app.base, { ...valid('bot@example.com'), website: 'http://spam' });
    assert.equal(res.status, 200);
    assert.equal(app.db.count(), 0);
  });

  test('foreign origin, wrong type, oversize body and bad JSON are refused', async () => {
    assert.equal((await post(app.base, valid(), { origin: 'https://evil.example' })).status, 403);
    assert.equal((await post(app.base, valid(), { type: 'text/plain' })).status, 415);
    assert.equal(
      (await post(app.base, { ...valid(), pad: 'x'.repeat(3000) }, { ip: '203.0.113.9' })).status,
      413,
    );
    assert.equal((await post(app.base, '{nope', { ip: '203.0.113.10' })).status, 400);
    assert.equal((await fetch(`${app.base}/hello/api/signup`)).status, 405);
    assert.equal(app.db.count(), 0);
  });

  test('more than 5 tries from one address in 10 minutes is 429', async () => {
    for (let i = 0; i < 5; i++) {
      assert.equal(
        (await post(app.base, valid(`r${i}@example.com`), { ip: '192.0.2.7' })).status,
        200,
      );
    }
    const res = await post(app.base, valid('r6@example.com'), { ip: '192.0.2.7' });
    assert.equal(res.status, 429);
    assert.equal(
      (await post(app.base, valid('other@example.com'), { ip: '192.0.2.8' })).status,
      200,
    );
  });

  test('a failed write is a 500, never a success, and logs no email', async () => {
    const broken = {
      add() {
        throw Object.assign(new Error('disk full for fail@example.com'), { code: 'SQLITE_FULL' });
      },
      count: () => 0,
    };
    const local = [];
    const bad = await start(OPEN_ENV, { store: broken, log: (m) => local.push(m) });
    const res = await post(bad.base, valid('fail@example.com'));
    assert.equal(res.status, 500);
    assert.deepEqual(await res.json(), { error: 'store' });
    assert.deepEqual(local, ['signup store failed: SQLITE_FULL']);
    assert.ok(local.every((l) => !l.includes('@') && !l.includes('203.0.113')));
    await bad.close();
  });
});

describe('limiter', () => {
  test('window slides', () => {
    let t = 0;
    const l = createLimiter({ limit: 2, windowMs: 1000, now: () => t });
    assert.ok(l.take('k'));
    assert.ok(l.take('k'));
    assert.ok(!l.take('k'));
    t = 1001;
    assert.ok(l.take('k'));
  });
});

describe('retention and withdrawal (US5)', () => {
  let dir;
  before(() => (dir = mkdtempSync(join(tmpdir(), 'hello-test-'))));
  after(() => rmSync(dir, { recursive: true, force: true }));

  test('rows expire one year after signup', () => {
    const store = openStore(join(dir, 'r.db'));
    const t0 = Date.UTC(2026, 11, 17);
    assert.ok(store.add('old@example.com', 'v', t0));
    assert.ok(store.add('new@example.com', 'v', t0 + 200 * 86_400_000));
    assert.equal(store.purgeExpired(t0 + 364 * 86_400_000), 0);
    assert.equal(store.purgeExpired(t0 + 365 * 86_400_000), 1);
    assert.equal(store.count(), 1);
    store.close();
  });

  test('withdrawal removes one address; purge-all removes the rest; data survives reopen', () => {
    const path = join(dir, 'w.db');
    let store = openStore(path);
    store.add('a@example.com', 'v', Date.now());
    store.add('b@example.com', 'v', Date.now());
    assert.equal(store.add('a@example.com', 'v', Date.now()), false);
    store.close();
    store = openStore(path);
    assert.equal(store.count(), 2);
    assert.equal(store.remove('a@example.com'), 1);
    assert.equal(store.remove('a@example.com'), 0);
    assert.equal(store.removeAll(), 1);
    assert.equal(store.count(), 0);
    store.close();
  });
});
