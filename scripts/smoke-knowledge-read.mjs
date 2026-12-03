import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

// Isolated production UI acceptance. Never accesses existing user data or live platforms.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'novel-knowledge-read-'));
const data = path.join(temporary, 'data');
const screenshots = path.join(root, 'test-results', 'knowledge-read');
let server;
let browser;
try {
  // The server discovers .env from its app root; DATA_DIR/cwd alone are insufficient.
  fs.writeFileSync(
    path.join(temporary, 'package.json'),
    JSON.stringify({
      name: 'novel-agent',
      type: 'module',
      workspaces: ['packages/web', 'packages/server'],
    }),
  );
  fs.cpSync(path.join(root, 'build'), path.join(temporary, 'build'), { recursive: true });
  fs.cpSync(path.join(root, 'dist'), path.join(temporary, 'dist'), { recursive: true });
  fs.symlinkSync(
    path.join(root, 'node_modules'),
    path.join(temporary, 'node_modules'),
    process.platform === 'win32' ? 'junction' : 'dir',
  );
  fs.mkdirSync(data);
  const probe = createServer();
  probe.listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const port = probe.address().port;
  await new Promise((resolve) => probe.close(resolve));
  const base = `http://127.0.0.1:${port}`;
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) =>
      ['PATH', 'SYSTEMROOT', 'WINDIR', 'TEMP', 'TMP', 'HOME', 'USERPROFILE', 'LOCALAPPDATA'].includes(
        key.toUpperCase(),
      ),
    ),
  );
  Object.assign(env, {
    PORT: String(port),
    DATA_DIR: data,
    NODE_ENV: 'production',
    MODEL_API_KEY: '',
    MODEL_SECRETS_KEY: '',
    PLATFORM_SECRETS_KEY: '',
  });
  server = spawn(process.execPath, [path.join(temporary, 'build/packages/server/src/index.js')], {
    cwd: temporary,
    env,
    stdio: 'ignore',
  });
  let ready = false;
  for (let attempt = 0; attempt < 300; attempt++) {
    try {
      ready = (await fetch(`${base}/api/auth/session`)).ok;
    } catch {}
    if (ready || server.exitCode !== null) break;
    await delay(100);
  }
  assert.ok(ready, 'isolated production server starts');
  const health = await (await fetch(`${base}/api/health`)).json();
  const create = async (body) => {
    const result = await fetch(`${base}/api/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Platform-CSRF': health.platform.csrfToken },
      body: JSON.stringify(body),
    });
    assert.ok(result.ok);
    return result.json();
  };

  const project = await create({ title: 'Knowledge read fixture', genre: '测试', description: '' });
  const factRoute = `/api/projects/${project.id}/knowledge`;
  const created = await fetch(base + factRoute, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Platform-CSRF': health.platform.csrfToken },
    body: JSON.stringify({ type: 'fact', title: 'Fixture A', content: 'Original fixture content', tags: [], chapterIds: [] }),
  });
  assert.equal(created.status, 201);
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1050 } });
  page.setDefaultTimeout(20000);
  const runtimeErrors = [], consoleErrors = [], failedRequests = [], unexpectedRemote = [];
  page.on('pageerror', error => runtimeErrors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') consoleErrors.push(message.text()); });
  page.on('requestfailed', request => {
    const url = new URL(request.url());
    // The production CSP may reject the optional font before route interception.
    if (url.origin === 'https://fonts.googleapis.com' && url.pathname === '/css2') return;
    failedRequests.push({ origin: url.origin, path: url.pathname, error: request.failure()?.errorText });
  });
  // No remote network or real accounts. Only the exact fixture GET route is mocked below.
  await page.route('**/*', route => {
    const url = route.request().url();
    if (url.startsWith(base + '/') || url.startsWith('data:') || url.startsWith('blob:')) return route.continue();
    if (url.startsWith('https://fonts.googleapis.com/') || url.startsWith('https://fonts.gstatic.com/'))
      return route.fulfill({ status: 200, contentType: 'text/css', body: '' });
    unexpectedRemote.push(new URL(url).origin);
    return route.abort();
  });
  await page.addInitScript(id => {
    localStorage.setItem('novel-project', id);
    localStorage.setItem('novel-locale', 'zh-CN');
  }, project.id);
  await page.goto(base + '/assets/knowledge');
  const panel = page.getByRole('region', { name: '知识事实管理', exact: true });
  const library = panel.getByRole('region', { name: '事实列表', exact: true });
  const status = library.getByRole('status');
  try {
    await panel.getByRole('button', { name: '编辑事实：Fixture A', exact: true }).click();
  } catch (error) {
    console.log('Fixture diagnostics:', await page.locator('body').innerText());
    console.log('Selected project:', await page.evaluate(() => localStorage.getItem('novel-project')));
    console.log('Fixture knowledge:', await (await fetch(base + factRoute)).json());
    throw error;
  }
  await status.filter({ hasText: '事实库：1' }).waitFor();
  const title = panel.getByRole('textbox', { name: '事实标题', exact: true });
  const content = panel.getByRole('textbox', { name: '事实内容', exact: true });
  const tags = panel.getByRole('textbox', { name: '事实标签', exact: true });
  await title.fill('Unsaved edited title');
  await content.fill('Unsaved edited content');
  await tags.fill('draft-tag');
  const statusNode = await status.elementHandle();
  let release, searchReads = 0;
  const gate = new Promise(resolve => { release = resolve; });

  await page.route(url => url.origin === base && url.pathname === factRoute, async route => {
    if (route.request().method() !== 'GET') return route.fallback();
    const url = new URL(route.request().url());
    if (url.searchParams.get('q') !== 'missing-fixture') return route.fallback();
    searchReads++;
    if (searchReads === 1) {
      await gate;
      return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'Fixture read unavailable' }) });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
  });
  const started = page.waitForRequest(request => {
    const url = new URL(request.url());
    return request.method() === 'GET' && url.pathname === factRoute && url.searchParams.get('q') === 'missing-fixture';
  });
  await panel.getByRole('searchbox', { name: '搜索事实', exact: true }).fill('missing-fixture');
  await started;
  assert.equal(await library.getAttribute('aria-busy'), 'true');
  assert.equal(await status.textContent(), '正在加载事实…');
  assert.equal(await library.getByRole('article').count(), 0, 'old success hidden during new query');
  release();
  await panel.getByRole('alert').filter({ hasText: 'Fixture read unavailable' }).waitFor();
  assert.equal(await library.getAttribute('aria-busy'), 'false');
  assert.equal(await status.textContent(), '', 'no successful result announcement on failed read');
  assert.equal(await library.getByRole('article').count(), 0, 'no stale success cards');
  assert.equal(await library.getByRole('heading', { name: '没有找到匹配的事实', exact: true }).count(), 0, 'failure is not successful empty');
  assert.ok(!(await library.innerText()).includes('当前筛选结果'));
  assert.equal(await title.inputValue(), 'Unsaved edited title');
  assert.equal(await content.inputValue(), 'Unsaved edited content');
  assert.equal(await tags.inputValue(), 'draft-tag');
  await panel.getByRole('button', { name: '重新加载', exact: true }).click();
  await library.getByRole('heading', { name: '没有找到匹配的事实', exact: true }).waitFor();
  assert.equal(await status.textContent(), '事实库：0');
  assert.equal(await library.getAttribute('aria-busy'), 'false');
  assert.equal(await panel.getByRole('alert').count(), 0);
  assert.equal(await title.inputValue(), 'Unsaved edited title');
  assert.equal(await content.inputValue(), 'Unsaved edited content');
  assert.equal(await tags.inputValue(), 'draft-tag');
  assert.equal(await panel.getByRole('form', { name: '编辑事实', exact: true }).count(), 1);
  assert.equal(await statusNode.evaluate(node => node === document.querySelector('.knowledge-panel__library [role="status"]')), true, 'live status node remains stable');
  assert.equal(searchReads, 2, 'exactly failed search and explicit GET retry');
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 1050 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  }
  fs.mkdirSync(screenshots, { recursive: true });
  await page.screenshot({ path: path.join(screenshots, 'retry-empty-draft.png'), fullPage: true });
  assert.deepEqual(runtimeErrors, []);
  assert.deepEqual(unexpectedRemote, []);
  assert.deepEqual(failedRequests, []);
  const expected = consoleErrors.filter(message => message.includes('503') || (message.includes('fonts.googleapis.com') && message.includes('Content Security Policy')));
  assert.deepEqual(consoleErrors.filter(message => !expected.includes(message)), []);
  console.log('PASS knowledge success A → asynchronous search 503 → explicit retry empty; stable live status, busy state, no stale/false-empty results, retained dirty edit draft, desktop/mobile, no unexpected browser failures.');
  console.log('Expected console errors:', expected.length, 'Screenshot:', screenshots);
} finally {
  if (browser) await browser.close();
  if (server && server.exitCode === null) {
    const exited = once(server, 'exit');
    server.kill();
    await exited;
  }
  fs.rmSync(temporary, { recursive: true, force: true });
}
