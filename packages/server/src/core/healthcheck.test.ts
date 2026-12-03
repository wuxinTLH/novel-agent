import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { checkHealth, HEALTHCHECK_TIMEOUT_MS } from './healthcheck.js';
import { createInitializationApplication } from '../features/initialization/application.js';

async function listen(t: TestContext, handler: http.RequestListener) {
  const server = http.createServer(handler);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  return { server, env: { PORT: String(address.port) } };
}

function json(res: http.ServerResponse, value: unknown, status = 200) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(value));
}

test('custom PORT, normal anonymous discovery, Init and manual-restart states are live', async t => {
  for (const status of [{ required: false }, { required: true }, { required: false, restartRequired: true }]) {
    const { env } = await listen(t, (req, res) => {
      assert.equal(req.method, 'GET');
      assert.equal(req.url, '/api/init/status');
      assert.equal(req.headers.host, '127.0.0.1:' + env.PORT);
      assert.equal(req.headers.cookie, undefined);
      assert.equal(req.headers.authorization, undefined);
      assert.equal(req.headers['x-init-token'], undefined);
      assert.equal(req.headers['x-forwarded-host'], undefined);
      json(res, status);
    });
    assert.equal(await checkHealth(env), true);
  }
});

test('trusted origin supplies headers only: unresolvable public host still connects to loopback', async t => {
  const { env } = await listen(t, (req, res) => {
    assert.equal(req.socket.localAddress, '127.0.0.1');
    assert.equal(req.headers.host, 'never-resolve.invalid:4443');
    assert.equal(req.headers.origin, 'https://never-resolve.invalid:4443');
    assert.equal(req.headers.cookie, undefined);
    json(res, { required: true });
  });
  assert.equal(await checkHealth({ ...env, NOVEL_TRUSTED_PUBLIC_ORIGIN: 'https://never-resolve.invalid:4443' }), true);
});

test('invalid configuration fails closed before sending requests', async t => {
  let requests = 0;
  const { env } = await listen(t, (_req, res) => { requests++; json(res, { required: false }); });
  for (const PORT of ['0', '-1', '65536', '1.5', 'NaN', '3001/evil', 'https://evil.invalid']) {
    assert.equal(await checkHealth({ PORT }), false, PORT);
  }
  for (const origin of ['http://evil.invalid', 'https://user:secret@evil.invalid', 'https://evil.invalid/path',
    'https://evil.invalid?x=1', 'https://evil.invalid#x', ' https://evil.invalid', 'https://*.invalid']) {
    assert.equal(await checkHealth({ ...env, NOVEL_TRUSTED_PUBLIC_ORIGIN: origin }), false);
  }
  for (const timeout of [0, -1, 0.5, NaN, HEALTHCHECK_TIMEOUT_MS + 1]) {
    assert.equal(await checkHealth(env, timeout), false);
  }
  assert.equal(requests, 0);
});

test('rejected/error statuses are unhealthy even with a plausible JSON body', async t => {
  for (const status of [201, 204, 301, 302, 307, 400, 401, 403, 404, 429, 500, 503]) {
    const { env } = await listen(t, (_req, res) => json(res, { required: false }, status));
    assert.equal(await checkHealth(env), false, String(status));
  }
});

test('redirect is never followed, including to another loopback listener', async t => {
  let followed = 0;
  const target = await listen(t, (_req, res) => { followed++; json(res, { required: false }); });
  const { env } = await listen(t, (_req, res) => {
    res.writeHead(302, { Location: 'http://127.0.0.1:' + target.env.PORT + '/secret' }); res.end();
  });
  assert.equal(await checkHealth(env), false);
  assert.equal(followed, 0);
});

test('wrong or oversized bodies and headers never count as healthy', async t => {
  for (const body of ['{}', 'null', '[]', '{', '{"required":"false"}', '{"ok":true}',
    '{"required":true,"restartRequired":true}', '{"required":false,"restartRequired":false}',
    '{"required":false,"extra":"unexpected"}', ' '.repeat(1025) + '{"required":false}']) {
    const { env } = await listen(t, (_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(body);
    });
    assert.equal(await checkHealth(env), false);
  }
  for (const headers of [{ 'Content-Type': 'text/html' }, { 'Content-Type': 'application/jsonp' },
    { 'Content-Type': 'application/json', 'X-Oversize': 'x'.repeat(9000) }]) {
    const { env } = await listen(t, (_req, res) => { res.writeHead(200, headers); res.end('{"required":false}'); });
    assert.equal(await checkHealth(env), false);
  }
});

test('wall-clock deadline bounds silence and continuous trickle, not just idle sockets', async t => {
  for (const trickle of [false, true]) {
    const { env } = await listen(t, (_req, res) => {
      if (!trickle) return;
      res.writeHead(200, { 'Content-Type': 'application/json' }); res.write(' ');
      const interval = setInterval(() => res.write(' '), 10);
      res.on('close', () => clearInterval(interval));
    });
    const start = performance.now();
    assert.equal(await checkHealth(env, 100), false);
    assert.ok(performance.now() - start < 1500);
  }
});

test('refused connection and truncated responses are unhealthy without rejected promises', async t => {
  const { server, env } = await listen(t, (_req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': '100' });
    res.write('{"required":false}'); res.destroy();
  });
  assert.equal(await checkHealth(env), false);
  await new Promise<void>(resolve => server.close(() => resolve()));
  assert.equal(await checkHealth(env), false);
});

test('real isolated Init respects trusted Host/Origin, requires no token and reports recovery unhealthy', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'novel-healthcheck-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const origin = 'https://probe-only.invalid:4443';
  const runtime = createInitializationApplication({
    dir, env: { NOVEL_INIT_TOKEN: 'test-only-token-'.repeat(3), NOVEL_TRUSTED_PUBLIC_ORIGIN: origin }, serveWeb: false,
  });
  const { env } = await listen(t, runtime.app);
  assert.equal(await checkHealth(env), false, 'Init must retain exclusive trusted Host enforcement');
  assert.equal(await checkHealth({ ...env, NOVEL_TRUSTED_PUBLIC_ORIGIN: origin }), true);
  fs.writeFileSync(path.join(dir, '.init-journal.json'), '{}');
  assert.equal(await checkHealth({ ...env, NOVEL_TRUSTED_PUBLIC_ORIGIN: origin }), false);
});
