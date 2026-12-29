// Run with node --test deploy/link-cancel.test.mjs and Caddy 2 on PATH.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';

const notice = {
  error: 'client_update_required',
  message: '링크를 취소하지 못했어요. 새로고침한 뒤 다시 시도해 주세요.',
};

async function listen(server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return `127.0.0.1:${server.address().port}`;
}

test('060 both public paths retire legacy cancellation through rollout and rollback', async (t) => {
  let oldServer = true;
  let mutations = 0;
  const upstream = createServer((req, res) => {
    if (req.method === 'DELETE' && req.url === '/pair/links/current/retired') {
      if (oldServer) return res.writeHead(404).end();
      if (!req.headers.origin) return res.writeHead(403).end();
      return res.writeHead(410, { 'Content-Type': 'application/json' }).end(JSON.stringify(notice));
    }
    if (req.method === 'DELETE' && req.url !== '/pair/links/example/read-only') mutations++;
    res.writeHead(req.method === 'GET' ? 200 : 204).end();
  });
  const backend = await listen(upstream);
  t.after(() => upstream.close());
  const probe = createServer();
  const address = await listen(probe);
  await new Promise((resolve) => probe.close(resolve));
  const base = `http://${address}`;
  const config = readFileSync(new URL('./Caddyfile', import.meta.url), 'utf8')
    .replace('{', '{\n\tadmin off\n\tpersist_config off')
    .replaceAll('server:3000', backend);
  const home = mkdtempSync(join(tmpdir(), 'link-proxy-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const proxy = spawn('caddy', ['run', '--config', '-', '--adapter', 'caddyfile'], {
    cwd: home,
    env: { HOME: home, PATH: process.env.PATH, SITE_ADDRESS: base },
    stdio: ['pipe', 'ignore', 'inherit'],
  });
  t.after(async () => {
    if (proxy.kill()) await once(proxy, 'close');
  });
  proxy.stdin.end(config);
  for (let i = 0; i < 100; i++) {
    if (await fetch(`${base}/api/health`).catch(() => null)) break;
    await delay(30);
  }

  for (oldServer of [true, false, true]) {
    for (const prefix of ['', '/api']) {
      const links = `${base}${prefix}/pair/links`;
      const legacy = `${links}/current`;
      const init = { method: 'DELETE', headers: { Origin: base } };
      const response = await fetch(legacy, init);
      assert.equal(response.status, 410);
      assert.equal(response.headers.get('x-dadeul-link-cancel'), 'retired');
      assert.deepEqual(await response.json(), notice);
      assert.equal((await fetch(`${legacy}/`, init)).status, 410);
      assert.equal(mutations, 0);
      const probe = await fetch(legacy, { method: 'DELETE' });
      assert.equal(probe.status, oldServer ? 410 : 403);
      assert.equal(probe.headers.get('x-dadeul-link-cancel'), 'retired');
      assert.equal((await fetch(legacy)).status, 200);
      assert.equal((await fetch(`${links}/example/read-only`, init)).status, 204);
    }
  }
});
