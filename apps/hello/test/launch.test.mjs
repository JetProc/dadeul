import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const html = read('../public/index.html');
const reel = read('../public/assets/reel.js');

test('048 shows the connection scope, open source links and first story without a dialog', () => {
  const how = html.split('id="how"')[1].split('</section>')[0];
  for (const name of ['피클', '키링', '닷츠', '뮤즈', '듀엣', 'Spark']) {
    assert.ok(how.includes(name) && reel.includes(name), name);
  }
  assert.doesNotMatch(html + reel, /카나나|kanana/i);
  assert.match(reel, /'현우', 'keyring'/);
  assert.match(reel, /'재희', 'spark'/);
  assert.doesNotMatch(html + reel, /·/);
  assert.match(
    html.replaceAll(/<[^>]+>/g, ''),
    /오픈소스, 웹\(PWA\) 우선 출시, 개인 AI 비서 연결 필수/,
  );
  assert.equal(html.match(/연결 방식 지원/g)?.length, 1);
  assert.doesNotMatch(html.split('id="privacy"')[1], /연결 방식 지원|Spark/);
  assert.match(html, /방 하나에 AI 하나가 대화를 엿보는 게 아니라/);
  assert.match(html, /PWA로 먼저 나와요/);
  assert.equal(html.match(/href="https:\/\/github.com\/JetProc\/dadeul"/g)?.length, 2);
  assert.ok(html.includes('href="https://github.com/JetProc/dadeul/blob/main/LICENSE"'));
  assert.deepEqual(
    [...html.matchAll(/<details data-room="(\w+)" open>/g)].map((m) => m[1]),
    ['friends'],
  );
  const safety = html.split('id="safety"')[1].split('</section>')[0];
  for (const phrase of ['방마다', '자동으로', '건별로 직접 승인'])
    assert.ok(safety.includes(phrase));
});

test('048 shares a landscape preview and lists only the public introduction', () => {
  const url = 'https://dadeul.app/hello';
  assert.ok(html.includes('rel="canonical" href="' + url + '"'));
  assert.ok(html.includes('property="og:url" content="' + url + '"'));
  for (const tag of ['property="og:image"', 'name="twitter:image"'])
    assert.ok(html.includes(tag + ' content="' + url + '/assets/launch.png"'));
  const png = readFileSync(new URL('../public/assets/launch.png', import.meta.url));
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1200, 630]);
  assert.match(read('../../web/public/robots.txt'), /Sitemap: https:\/\/dadeul.app\/sitemap.xml/);
  assert.deepEqual(
    [...read('../../web/public/sitemap.xml').matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1]),
    [url],
  );
});

test('048 declares each variable font subset once', () => {
  const fonts = read('../public/assets/fonts.css');
  const urls = fonts.match(/url\([^)]+\.woff2\)/g);
  assert.equal(new Set(urls).size, 124);
  assert.equal(urls.length, 124);
  assert.ok(Buffer.byteLength(fonts) < 100000);
});

test('048 keeps signup disabled while loading, closed or unavailable and preserves the payload', async () => {
  assert.match(html, /id="submit"[^>]*disabled/);
  assert.match(html, /신청 가능 여부를 확인하고 있어요/);
  for (const state of ['closed', 'error', 'open']) {
    const nodes = new Map();
    function get(id) {
      if (!nodes.has(id))
        nodes.set(id, {
          disabled: true,
          value: '',
          checked: true,
          dataset: {},
          append() {},
          focus() {},
          removeAttribute() {},
          addEventListener(type, listener) {
            this[type] = listener;
          },
        });
      return nodes.get(id);
    }
    let resolveStatus, payload;
    const status = new Promise((resolve) => {
      resolveStatus = resolve;
    });
    const ready = runInNewContext(read('../public/assets/hello.js'), {
      document: { getElementById: get, querySelectorAll: () => [], createElement: get },
      fetch: async (url, options) => {
        if (url === '/hello/api/status') return status;
        assert.equal(url, '/hello/api/signup');
        payload = JSON.parse(options.body);
        return { ok: true };
      },
    });
    assert.equal(get('submit').disabled, true);
    resolveStatus({
      ok: state !== 'error',
      json: async () => ({
        open: state === 'open',
        policy: { operator: '가상', contact: 'hello@example.com' },
      }),
    });
    await ready;
    assert.equal(get('submit').disabled, state !== 'open');
    if (state === 'open') {
      get('email').value = 'tester@example.com';
      get('signup').submit({ preventDefault() {} });
      assert.deepEqual(payload, {
        email: 'tester@example.com',
        consent: true,
        notice: true,
        website: '',
      });
    } else assert.match(get('status').textContent, state === 'closed' ? /곧 열려요/ : /새로고침/);
  }
});
