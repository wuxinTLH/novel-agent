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
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'novel-manual-upload-'));
const data = path.join(temporary, 'data');
const screenshots = path.join(root, 'test-results', 'manual-chapter-upload');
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
  const project = await create({ title: 'Upload protection fixture', genre: '测试', description: 'Synthetic disposable draft only.' });
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' });
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  const errors = [];
  const failedRequests = [];
  const optionalFontFailures = [];
  let uploads = 0;
  let rejectUpload = false;
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().includes('422 (Unprocessable Entity)') &&
      !(message.text().includes('fonts.googleapis.com') && message.text().includes('Content Security Policy')))
      errors.push(message.text());
  });
  page.on('requestfailed', (request) => {
    const url = new URL(request.url());
    // CSP blocks this optional stylesheet before routing, as in the chapter-catalog smoke.
    if (request.resourceType() === 'stylesheet' && url.origin === 'https://fonts.googleapis.com' && url.pathname === '/css2') {
      optionalFontFailures.push(url.pathname); return;
    }
    if (request.failure()?.errorText !== 'net::ERR_ABORTED') failedRequests.push(url.pathname);
  });
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== base) return route.fulfill({ status: 200, body: '', contentType: 'text/css' });
    if (url.pathname === '/api/file-sandbox/chapter') {
      uploads++;
      if (rejectUpload) return route.fulfill({ status: 422, contentType: 'application/json', body: JSON.stringify({ error: 'Synthetic upload failure' }) });
    }
    return route.continue();
  });
  await page.addInitScript((id) => { localStorage.setItem('novel-project', id); }, project.id);
  await page.goto(base);
  try { await page.getByRole('button', { name: /^章节书稿/ }).click(); } catch (error) { console.error('Boot DOM:', await page.locator('body').innerText(), errors); throw error; }
  await page.getByRole('button', { name: '添加正文（上传 / 手动编写）', exact: true }).click();
  const modal = page.getByRole('dialog', { name: '手动添加正文', exact: true });
  const file = modal.getByLabel('上传 TXT 正文（可选，最多 2 MB）', { exact: true });
  // React serializes the controlled textarea value as child text, included by its wrapping label.
  const content = modal.getByRole('textbox', { name: /^正文/ });
  const title = modal.getByLabel('章节标题', { exact: true });
  const dialog = page.getByRole('alertdialog');
  const fixture = (name, text) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(text) });
  await file.setInputFiles(fixture('first.txt', 'First synthetic chapter text'));
  await page.waitForFunction(() => document.querySelector('textarea')?.value === 'First synthetic chapter text');
  assert.equal(uploads, 1, 'empty editor uploads immediately');
  assert.equal(await dialog.count(), 0, 'empty editor has no replacement confirmation');
  assert.equal(await title.inputValue(), 'first');
  await title.fill('My unsaved title');
  await content.fill('My unsaved draft');
  await file.setInputFiles(fixture('replacement.txt', 'Second synthetic chapter text'));
  await dialog.getByRole('heading', { name: '替换当前正文？', exact: true }).waitFor();
  assert.equal(uploads, 1, 'confirmation precedes network side effect');
  assert.equal(await file.isDisabled(), true);
  assert.equal(await content.isDisabled(), true);
  // Force a duplicate DOM change while pending, beyond the disabled-control protection.
  await file.evaluate((input) => {
    const files = new DataTransfer(); files.items.add(new File(['duplicate'], 'duplicate.txt', { type: 'text/plain' }));
    input.files = files.files; input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  assert.equal(uploads, 1);
  await dialog.getByRole('button', { name: '取消', exact: true }).click();
  await page.waitForFunction(() => !document.querySelector('input[type="file"]')?.disabled);
  assert.equal(await content.inputValue(), 'My unsaved draft');
  assert.equal(await title.inputValue(), 'My unsaved title');
  assert.ok((await modal.innerText()).includes('first.txt'), 'cancel keeps prior filename');
  assert.equal(uploads, 1);
  await file.setInputFiles(fixture('replacement.txt', 'Second synthetic chapter text'));
  await dialog.getByRole('button', { name: '上传并替换', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('textarea')?.value === 'Second synthetic chapter text');
  assert.equal(uploads, 2);
  assert.equal(await title.inputValue(), 'My unsaved title', 'successful replacement retains author title');
  assert.ok((await modal.innerText()).includes('replacement.txt'));
  rejectUpload = true;
  await file.setInputFiles(fixture('failed.txt', 'Rejected synthetic text'));
  await dialog.getByRole('button', { name: '上传并替换', exact: true }).click();
  await modal.getByText('Synthetic upload failure', { exact: true }).waitFor();
  assert.equal(uploads, 3);
  assert.equal(await content.inputValue(), 'Second synthetic chapter text');
  assert.equal(await title.inputValue(), 'My unsaved title');
  assert.ok((await modal.innerText()).includes('replacement.txt'), 'failed upload keeps last successful filename');
  assert.equal(await file.isDisabled(), false);
  await page.setViewportSize({ width: 390, height: 844 });
  await file.setInputFiles(fixture('narrow.txt', 'Narrow synthetic text'));
  await dialog.getByRole('heading', { name: '替换当前正文？', exact: true }).waitFor();
  const geometry = () => page.evaluate(() => ({
    width: innerWidth, scrollWidth: document.documentElement.scrollWidth,
    overflow: [...document.querySelectorAll('body *')].map((node) => { const rect = node.getBoundingClientRect(); return { tag: node.tagName, className: String(node.className), left: rect.left, right: rect.right, width: rect.width }; }).filter((rect) => rect.right > innerWidth + 1 || rect.left < -1).slice(0, 25),
    animations: document.getAnimations().map((animation) => ({ state: animation.playState, type: animation.constructor.name })),
  }));
  // Responsive CSS transitions keep the desktop grid briefly in flight after resize,
  // even with reduced-motion. Await finite animations; never mask stable overflow.
  await page.waitForFunction(() => document.getAnimations().every((animation) =>
    animation.playState !== 'running' || animation.effect?.getComputedTiming().iterations === Infinity,
  ));
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const settled = await geometry();
  assert.ok(settled.scrollWidth <= settled.width + 1, 'no narrow viewport overflow: ' + JSON.stringify(settled));
  fs.mkdirSync(screenshots, { recursive: true });
  await page.screenshot({ path: path.join(screenshots, 'confirmation-390.png'), fullPage: true });
  await dialog.getByRole('button', { name: '取消', exact: true }).click();
  assert.deepEqual(errors, [], 'no unexpected browser errors');
  assert.deepEqual(failedRequests, [], 'no unexpected failed requests');
  console.log('Known optional-font CSP request failures:', optionalFontFailures.length);
  console.log('PASS: isolated empty-editor upload, pre-upload confirm, duplicate pending event, cancel preserving content/title/filename, approved replacement, failed upload preservation, narrow confirmation; no paid or real-data calls.');
} finally {
  if (browser) await browser.close();
  if (server && server.exitCode === null) { const exited = once(server, 'exit'); server.kill(); await exited; }
  fs.rmSync(temporary, { recursive: true, force: true });
}
