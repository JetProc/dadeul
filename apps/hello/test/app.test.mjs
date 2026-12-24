// Spec 025 acceptance tests. Fictional addresses only (example.com), in-memory or temp databases.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, beforeEach, describe, test } from 'node:test';
import { runInNewContext } from 'node:vm';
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
    assert.match(html, /너무 많아 헷갈리죠\?/);
    assert.match(html, /내 사정 카드/);
    assert.match(html, /연결 문장 하나를/);
    assert.match(html, /각자 개인 AI를 연결해야 방에 들어가 대화할 수 있어요/);
    assert.match(html, /지금은 연결한 AI에게 전달되지 않아요/);
    assert.doesNotMatch(html, /AI가 내 상황을 이해|AI 확인/);
    assert.equal(html.match(/<form id="signup"/g)?.length, 1);
    assert.match(html, /친구 단톡방/);
    assert.match(html, /가족 톡방/);
    assert.match(html, /연인/);
    assert.match(html, /개인정보 보호/);
    assert.match(html, /보여 줄 정보는 내가 정해요/);
    assert.match(html, /자주 묻는 질문/);
    assert.ok(html.includes('<h2 id="apply-title">출시 알림 받기</h2>'));
    assert.match(html, /id="connect" aria-haspopup="dialog"/);
    assert.match(html, /쓰던 AI를 연결해요/);
    assert.match(html, /이런 대화를 나눠요/);
    for (const room of ['모임', '가족 톡방', '친구 단톡방', '연인']) {
      assert.match(html, new RegExp(room));
    }
    const rooms = Array.from(html.matchAll(/data-room="([^"]+)"/g), (match) => match[1]);
    assert.deepEqual(rooms, ['family', 'friends', 'couple', 'group']);
    assert.ok(html.indexOf('data-room="couple"') < html.indexOf('<form id="signup"'));
    assert.equal((html.match(/type="email"/g) ?? []).length, 1);
    assert.equal((html.match(/type="checkbox"/g) ?? []).length, 2);
    assert.match(html, /href="#signup"/);
    assert.doesNotMatch(html, /대리인|약속 시간 조율|MCP|OAuth|API|토큰|JSON|URL/);
    assert.doesNotMatch(html, /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u);
    // Only explicit repository and license navigation may leave the site.
    const local = html.replaceAll(
      /<a href="https:\/\/github\.com\/JetProc\/dadeul(?:\/blob\/main\/LICENSE|\/tree\/main\/packages\/privacy-guard)?">/g,
      '',
    );
    assert.doesNotMatch(local, /\/api\/|\/assets\/index-|https?:\/\/(?!dadeul\.app\/)/);
  });

  test('US7.1–US7.2 follows the Stitch design system with self-hosted fonts and hand-drawn marks', async () => {
    const html = await (await fetch(`${app.base}/hello`)).text();
    assert.match(html, /너무 많아 헷갈리죠\?/);
    assert.match(html, /내 사정 카드/);
    assert.match(html, /쓰던 AI를 연결해요/);
    assert.match(html, /이런 대화를 나눠요/);
    assert.match(html, /보여 줄 정보는 내가 정해요/);
    assert.match(html, /자주 묻는 질문/);
    const beforeApply = html.slice(0, html.indexOf('<section class="apply'));
    assert.deepEqual(
      Array.from(beforeApply.matchAll(/data-room="([^"]+)"/g), (m) => m[1]),
      ['family', 'friends', 'couple', 'group'],
    );
    assert.ok(html.includes('rel="stylesheet" href="/hello/assets/fonts.css"'));
    assert.ok(html.includes('href="#how"'));
    assert.doesNotMatch(html, /fonts\.googleapis\.com|fonts\.gstatic\.com/);
    assert.doesNotMatch(html, /style="/);
    assert.match(html, /<svg[^>]+aria-hidden="true"/);
    const fontsCss = await fetch(`${app.base}/hello/assets/fonts.css`);
    assert.equal(fontsCss.status, 200);
    const fontCss = await fontsCss.text();
    assert.doesNotMatch(fontCss, /Gaegu/i);
    assert.match(fontCss, /font-family: ["']Noto Sans KR["']/);
    assert.match(fontCss, /url\(\/hello\/assets\/fonts\/[^)]+\.woff2\)/);
    const fontUrl = fontCss.match(/url\(([^)]+\.woff2)\)/)?.[1];
    assert.ok(fontUrl);
    const font = await fetch(`${app.base}${fontUrl}`);
    assert.equal(font.status, 200);
    assert.equal(font.headers.get('content-type'), 'font/woff2');
    assert.match(html, /name="theme-color" content="#FCFAF7"/);
    const css = await (await fetch(`${app.base}/hello/assets/hello.css`)).text();
    assert.match(css, /--font-title: "Noto Sans KR"/);
    assert.match(css, /#signup\s*\{[^}]*scroll-margin-top:/);
    assert.match(css, /#how,[\s\S]*?#faq\s*\{[^}]*scroll-margin-top:/);
    assert.doesNotMatch(css, /Gaegu/i);
    assert.doesNotMatch(html, /Gaegu/i);
    assert.match(css, /font-size: 16px/);
    assert.match(css, /min-height: 44px/);
    assert.match(css, /--bg:\s*#fcfaf7/);
    assert.match(css, /--surface:\s*#fff/);
    assert.match(css, /--ai-surface:\s*#f6f3ef/);
    assert.match(css, /--ai-line:\s*#b7a389/);
    assert.match(css, /--brand:\s*#b52462/);
    assert.match(css, /--ease-spring:\s*cubic-bezier\(0\.22, 1, 0\.36, 1\)/);
    assert.match(css, /--felt-texture:\s*url\("data:image\/svg\+xml,/);
    assert.match(css, /feTurbulence/);
    assert.match(css, /background-image:\s*var\(--felt-vignette\),\s*var\(--felt-texture\)/);
    assert.match(css, /--on-brand:\s*#fff/);
    assert.match(css, /border:\s*2px solid rgb\(138 117 96/);
    assert.doesNotMatch(css, /dashed/);
    assert.doesNotMatch(html, /카카오|Google|로그인/);
    assert.match(css, /border-radius:\s*9999px/);
    assert.match(css, /scale\(1\.02,\s*0\.97\)/);
    assert.match(css, /appearance:\s*none/);
    assert.match(
      css,
      /\.signup a,\s*\.foot a,\s*\.privacy-body a,\s*\.mail-link\s*\{[^}]*min-height:\s*44px/,
    );
    assert.match(css, /prefers-reduced-motion:\s*reduce/);
    assert.match(css, /prefers-reduced-motion:\s*reduce[\s\S]*?\.btn[\s\S]*?transition:/);
    assert.match(
      css,
      /prefers-reduced-motion:\s*reduce[\s\S]*?:root \.btn:active[\s\S]*?transform:\s*none/,
    );
    assert.doesNotMatch(css, /backdrop-filter/);
    assert.doesNotMatch(css, /--neu-|\bneu-|\bglass-/);
    assert.doesNotMatch(css, /font-size:\s*26px/);
    assert.doesNotMatch(css, /#2563eb|#0a84ff|#007aff|prefers-color-scheme:\s*dark/);
    assert.doesNotMatch(css, /fonts\.googleapis\.com|fonts\.gstatic\.com/);
  });

  test('serves assets and refuses traversal', async () => {
    assert.equal((await fetch(`${app.base}/hello/assets/hello.js`)).status, 200);
    assert.equal((await fetch(`${app.base}/hello/assets/../../src/app.mjs`)).status, 404);
    assert.equal((await fetch(`${app.base}/hello/assets/%2e%2e/%2e%2e/package.json`)).status, 404);
    assert.equal((await fetch(`${app.base}/other`)).status, 404);
  });

  test('serves the local assistant portraits', async () => {
    for (const file of [
      'pickle.jpg',
      'duet.jpg',
      'muse.jpg',
      'dots.jpg',
      'keyring.png',
      'gemini.png',
    ]) {
      const response = await fetch(`${app.base}/hello/assets/${file}`);
      assert.equal(response.status, 200);
      assert.equal(
        response.headers.get('content-type'),
        file.endsWith('.png') ? 'image/png' : 'image/jpeg',
      );
    }
  });

  test('047 keeps four expandable examples and checks generated copy against 026', () => {
    const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
    const reel = readFileSync(new URL('../public/assets/reel.js', import.meta.url), 'utf8');
    const signup = readFileSync(new URL('../public/assets/hello.js', import.meta.url), 'utf8');
    assert.equal(html.match(/<details data-room=/g)?.length, 4);
    for (const phrase of ['빌린', '장보기', '성수동', '준비물']) assert.ok(html.includes(phrase));
    for (const content of [html, reel, signup.replace('JSON.stringify(', '')]) {
      assert.doesNotMatch(
        content,
        /대리인|약속\s*시간을?\s*조율|MCP|OAuth|API|토큰|JSON|URL|\p{Extended_Pictographic}/u,
      );
      assert.doesNotMatch(content, /AI(?: 비서)?(?:가 없어도| 없이도)|기본\s*비서|카드만 만들면/);
    }
    assert.match(reel, /락토프리/);
    assert.match(reel, /우유 한 팩/);
    assert.match(reel, /공유한 취향/);
    assert.match(reel, /장보기 기록/);
    assert.match(signup, /mail-link/);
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

  test('050 US3.2 accepts a valid signup without a personal AI connection', async () => {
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

// Exercise the production event handlers without a network, clipboard or browser dependency.
function mountReel(reducedMotion = true) {
  const elements = new Map();
  const select = (name) => {
    if (!elements.has(name)) elements.set(name, element());
    return elements.get(name);
  };
  const controls = ['prev', 'play', 'next'];
  function element() {
    return {
      style: { removeProperty() {}, setProperty() {} },
      classList: { add() {}, remove() {} },
      setAttribute(key, value) {
        this[key] = value;
      },
      querySelector: select,
      querySelectorAll: (selector) => (selector === 'nav button' ? controls.map(select) : []),
      append() {},
      focus() {
        this.focused = true;
      },
      scrollIntoView() {},
      showModal() {
        this.open = true;
      },
      close() {
        this.open = false;
      },
      offsetWidth: 300,
      offsetHeight: 300,
      clientWidth: 390,
      clientHeight: 360,
    };
  }
  const script = readFileSync(new URL('../public/assets/reel.js', import.meta.url), 'utf8');
  runInNewContext(script, {
    document: { querySelector: select, createElement: element },
    window: { addEventListener() {} },
    getComputedStyle: () => ({ getPropertyValue: () => '12px' }),
    matchMedia: () => ({ matches: reducedMotion }),
    performance,
    cancelAnimationFrame() {},
    setTimeout() {},
    clearTimeout() {},
  });
  return select;
}

describe('043 Reelmark', () => {
  test('047 requires personal AI in metadata and copy, keeping both links and one form', () => {
    const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
    assert.equal(html.match(/content="[^"]*개인 AI를 연결/g)?.length, 2);
    assert.match(html, /각자 개인 AI를 연결해야/);
    assert.match(html, /가상 예시/);
    assert.deepEqual(
      Array.from(html.matchAll(/href="#signup">([^<]+)/g), (m) => m[1]),
      ['출시 알림 받기', '출시 알림 받기'],
    );
    assert.equal(html.match(/<form id="signup"/g)?.length, 1);
    for (const id of ['consent', 'notice'])
      assert.ok(html.includes('id="' + id + '" type="checkbox" required'));
    assert.match(html, /id="faq"/);
    assert.match(html, /id="privacy"/);
    assert.match(html, /실제 복사나 연결이 없는 가상 예시/);
  });

  test('US1.2 starts paused with reduced motion and wraps both ways', () => {
    const get = mountReel();
    assert.equal(get('play')['aria-label'], '재생');
    get('prev').onclick();
    assert.match(get('#position').textContent, /동네 친구들/);
    get('next').onclick();
    assert.match(get('#position').textContent, /우리 가족/);
    get('play').onclick();
    assert.equal(get('play')['aria-label'], '일시정지');
  });

  test('US2.1 compare both codes before returning to the family conversation', () => {
    const get = mountReel();
    get('next').onclick();
    get('#connect').onclick();
    const advance = get('#advance').onclick;
    assert.match(get('#guideTitle').textContent, /복사/);
    advance();
    assert.match(get('#example').innerHTML, /요청을 보냈어요.*4826/);
    advance();
    assert.match(get('#example').innerHTML, /피클<b>4826.*다들<b>4826/);
    assert.match(get('#explain').textContent, /다르면 승인하지/);
    advance();
    assert.match(get('#explain').textContent, /따로 확인/);
    advance();
    assert.equal(get('#guide').open, false);
    assert.match(get('#position').textContent, /우리 가족/);
  });

  test('US2.2 returns focus on Escape and close, but completes on the deck', () => {
    const get = mountReel();
    get('#connect').onclick();
    get('#guide').oncancel({ preventDefault() {} });
    assert.equal(get('#guide').open, false);
    assert.equal(get('#connect').focused, true);
    get('#connect').focused = false;
    get('#connect').onclick();
    get('#close').onclick();
    assert.equal(get('#connect').focused, true);
    get('#connect').onclick();
    for (let i = 0; i < 4; i++) get('#advance').onclick();
    assert.equal(get('#deck').focused, true);
  });

  test('US2.2 opening pauses playback and reopening resets the guide', () => {
    const get = mountReel(false);
    assert.equal(get('play')['aria-label'], '일시정지');
    get('#connect').onclick();
    assert.equal(get('play')['aria-label'], '재생');
    get('#advance').onclick();
    get('#back').onclick();
    assert.match(get('#guideTitle').textContent, /복사/);
    get('#advance').onclick();
    get('#close').onclick();
    assert.equal(get('#guide').open, false);
    get('#connect').onclick();
    assert.match(get('#guideTitle').textContent, /복사/);
  });
});
