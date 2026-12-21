import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const html = read('../public/index.html');
const reel = read('../public/assets/reel.js');

test('050 US1.1–US1.2 shows both owners and their assistants in the first room after the hero', () => {
  assert.match(html, /<\/dialog>\s*<\/div>\s*<section id="together"/);
  const section = html.split('id="together"')[1].split('id="stories"')[0];
  assert.match(section, /혼자 쓰던 AI/);
  assert.match(section, /내 AI와 친구의 AI가.*한 방에/);
  assert.doesNotMatch(section, /유일|최초|프롬프트/);
  const room = section.split('<article')[1].split('</article>')[0];
  assert.match(room, /소풍.*가상 예시/);
  assert.match(room, />나<.*내 피클.*김밥.*내 준비물 확인/s);
  assert.match(room, />지수<.*지수의 닷츠.*딸기.*지수의 준비물 확인/s);
  assert.doesNotMatch(room, /구매 금액|[0-9]원/);
});

test('050 US2.1–US2.2 distinguishes shared and hidden items in one owner view', () => {
  assert.equal(html.match(/id="safety"/g)?.length, 1);
  const safety = html.split('id="safety"')[1].split('</section>')[0];
  assert.match(safety, /방마다.*직접/);
  assert.match(safety, /준비물.*김밥.*class="fact">지수에게 공개/);
  assert.match(safety, /구매 금액.*class="guard">숨김/);
  assert.doesNotMatch(safety, /[0-9]원/);
  assert.match(safety, /AI에 보내기 전에.*자동으로/);
  assert.match(safety, /예약이나 결제.*건별로 직접 승인/);
});

test('050 US3.1 keeps connection instructions without repeating the room and sharing steps', () => {
  assert.equal(html.match(/id="how"/g)?.length, 1);
  const how = html.split('id="how"')[1].split('</section>')[0];
  assert.match(how, /연결 문장 하나를.*쓰던 AI/);
  assert.doesNotMatch(how, /공유할 사정 고르기|방에서 대화하기|<ol>/);
});

test('049 introduces familiar assistants and points both links to one signup form', () => {
  const title = html
    .match(/<h1>(.*?)<\/h1>/s)[1]
    .replaceAll(/<[^>]+>/g, ' ')
    .trim();
  assert.equal(title.replaceAll(/\s+/g, ' '), 'AI 비서, 너무 많아 헷갈리죠?');
  assert.match(
    html,
    /class="lead">각자 쓰던 AI를 하나씩 연결하세요. 가족, 친구, 연인과 채팅할 때도 나를 잘 아는 AI가 함께해요./,
  );
  assert.doesNotMatch(html, /엿보는/);
  assert.equal(html.match(/<form id="signup"/g)?.length, 1);
  const label = html.match(/id="apply-title">([^<]+)/)[1];
  assert.deepEqual(
    [...html.matchAll(/href="#signup">([^<]+)/g)].map((m) => m[1]),
    [label, label],
  );
});

test('049 shows the connection scope, open source links and first story without a dialog', () => {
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
  assert.match(how, /함께 쓰기 좋은 개인 AI/);
  assert.match(how, /공식 제휴.*연결 요청을 보낼 수 있는 환경/);
  assert.match(how, /기기와 요금제/);
  assert.doesNotMatch(html.split('id="privacy"')[1], /함께 쓰기 좋은 개인 AI|Spark/);
  assert.match(html, /PWA로 먼저 나와요/);
  assert.equal(html.match(/href="https:\/\/github.com\/JetProc\/dadeul"/g)?.length, 2);
  assert.ok(html.includes('href="https://github.com/JetProc/dadeul/blob/main/LICENSE"'));
  assert.deepEqual(
    [...html.matchAll(/<details data-room="(\w+)" open>/g)].map((m) => m[1]),
    ['family'],
  );
  const safety = html.split('id="safety"')[1].split('</section>')[0];
  assert.ok(
    safety.includes(
      '<a href="https://github.com/JetProc/dadeul/tree/main/packages/privacy-guard">보안 설계는 공개 저장소에서 직접 확인할 수 있어요</a>',
    ),
  );
  for (const phrase of ['방마다', '자동으로', '건별로 직접 승인'])
    assert.ok(safety.includes(phrase));
});

test('049 aligns the preview with the family shopping story', () => {
  for (const tag of ['name="description"', 'property="og:description"']) {
    const description = html.split(tag)[1].split('/>')[0];
    assert.match(description, /각자 쓰던 AI.*채팅/);
  }
  assert.match(html, /property="og:image:alt" content="[^"]*우유[^"]*달걀/);
  const family = html.split('data-room="family" open>')[1].split('</details>')[0];
  assert.match(family, /우유는 한 팩 남았고, 달걀이 다 떨어졌어요/);
});

test('049 shares a landscape preview and lists only the public introduction', () => {
  const url = 'https://dadeul.app/hello';
  assert.ok(html.includes('rel="canonical" href="' + url + '"'));
  assert.ok(html.includes('property="og:url" content="' + url + '"'));
  for (const tag of ['property="og:image"', 'name="twitter:image"'])
    assert.ok(html.includes(tag + ' content="' + url + '/assets/launch.png"'));
  const png = readFileSync(new URL('../public/assets/launch.png', import.meta.url));
  assert.ok(png.length <= 200_000, `launch.png: ${png.length} bytes`);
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

test('preserves the signup privacy notice, placeholders and effective date', () => {
  const notice = html.split('<details id="privacy"')[1].split('</details>')[0];
  assert.equal(
    createHash('sha256').update(notice).digest('hex'),
    '608f0fe702ddda8e3d249b0820d7316a4f2b1b75d08eb47526111c115394b1a0',
  );
});
