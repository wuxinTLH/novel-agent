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

// After production build: node scripts/smoke-app-dialog.mjs
// Copied server root cannot discover repository .env; no real data, credentials or paid calls.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'novel-app-dialog-'));
let server, browser;
try {
  fs.writeFileSync(path.join(temporary, 'package.json'), JSON.stringify({ name: 'novel-agent', type: 'module', workspaces: ['packages/web', 'packages/server'] }));
  for (const folder of ['build', 'dist']) fs.cpSync(path.join(root, folder), path.join(temporary, folder), { recursive: true });
  fs.symlinkSync(path.join(root, 'node_modules'), path.join(temporary, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
  const data = path.join(temporary, 'data'); fs.mkdirSync(data);
  const probe = createServer(); probe.listen(0, '127.0.0.1'); await once(probe, 'listening');
  const port = probe.address().port; await new Promise((resolve) => probe.close(resolve));
  const base = 'http://127.0.0.1:' + port;
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => ['PATH', 'SYSTEMROOT', 'WINDIR', 'TEMP', 'TMP', 'HOME', 'USERPROFILE', 'LOCALAPPDATA'].includes(key.toUpperCase())));
  Object.assign(env, { PORT: String(port), DATA_DIR: data, NODE_ENV: 'production', MODEL_API_KEY: '', MODEL_SECRETS_KEY: '', PLATFORM_SECRETS_KEY: '' });
  server = spawn(process.execPath, [path.join(temporary, 'build/packages/server/src/index.js')], { cwd: temporary, env, stdio: 'ignore' });
  let startupError; server.on('error', (error) => { startupError = error; });
  let ready = false;
  for (let attempt = 0; attempt < 300; attempt++) {
    if (startupError) throw startupError;
    try { ready = (await fetch(base + '/api/auth/session')).ok; } catch {}
    if (ready || server.exitCode !== null) break;
    await delay(100);
  }
  assert.ok(ready, 'isolated production server starts');
  const health = await (await fetch(base + '/api/health')).json();
  const created = await fetch(base + '/api/projects', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Platform-CSRF': health.platform.csrfToken }, body: JSON.stringify({ title: '对话框键盘隔离验收', genre: '科幻', description: '' }) });
  assert.equal(created.status, 201); const project = await created.json();
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ reducedMotion: 'reduce', viewport: { width: 1280, height: 1000 } });
  page.setDefaultTimeout(20000);
  const errors = [], failures = [], writes = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error' && !message.text().includes('fonts.googleapis.com')) errors.push(message.text()); });
  page.on('requestfailed', (request) => { if (new URL(request.url()).origin === base) failures.push(new URL(request.url()).pathname); });
  page.on('request', (request) => { if (request.method() !== 'GET' && new URL(request.url()).pathname.startsWith('/api/')) writes.push(new URL(request.url()).pathname); });
  await page.route('**/*', (route) => {
    const url = route.request().url();
    if (url.startsWith(base + '/') || url.startsWith('data:') || url.startsWith('blob:')) return route.continue();
    if (new URL(url).hostname === 'fonts.googleapis.com' || new URL(url).hostname === 'fonts.gstatic.com') return route.fulfill({ status: 200, contentType: 'text/css', body: '' });
    return route.abort();
  });
  await page.addInitScript((id) => { localStorage.setItem('novel-project', id); localStorage.setItem('novel-locale', 'zh-CN'); }, project.id);
  await page.goto(base + '/chapters');
  const open = page.getByRole('button', { name: '添加正文（上传 / 手动编写）', exact: true });
  await open.click();
  const modal = page.getByRole('dialog', { name: '手动添加正文', exact: true });
  const content = modal.getByRole('textbox', { name: /^正文/ });
  await content.fill('取消必须保留这份尚未保存的输入。');
  const close = modal.getByRole('button', { name: '关闭弹窗', exact: true });
  const alert = page.getByRole('alertdialog');
  const cancel = alert.getByRole('button', { name: '取消', exact: true });
  const confirm = alert.getByRole('button').last();
  const focused = async (locator) => { await page.waitForFunction((element) => element === document.activeElement, await locator.elementHandle()); };
  const checkDialog = async () => {
    await alert.waitFor(); await focused(cancel);
    assert.ok(await alert.evaluate((element) => {
      const label = document.getElementById(element.getAttribute('aria-labelledby'));
      const description = document.getElementById(element.getAttribute('aria-describedby'));
      return !!label?.textContent && !!description?.textContent;
    }), 'title and message are bound');
    await page.keyboard.press('Shift+Tab'); await focused(confirm);
    await page.keyboard.press('Tab'); await focused(cancel);
    await page.keyboard.press('Tab'); await focused(confirm);
    await page.keyboard.press('Tab'); await focused(cancel);
  };
  const before = writes.length;
  await close.click(); await checkDialog();
  await page.keyboard.press('Escape'); await alert.waitFor({ state: 'detached' }); await focused(close);
  assert.equal(await content.inputValue(), '取消必须保留这份尚未保存的输入。');
  assert.equal(writes.length, before, 'Escape has no mutation side effect');
  await close.press('Enter'); await checkDialog(); await cancel.press('Enter');
  await alert.waitFor({ state: 'detached' }); await focused(close);
  assert.equal(writes.length, before, 'keyboard Cancel has no mutation side effect');

  // Danger upload confirmation remains nested in Modal and retains its connected opener.
  const file = modal.getByLabel('上传 TXT 正文（可选，最多 2 MB）', { exact: true });
  const upload = async () => { await file.focus(); await file.setInputFiles({ name: 'dialog-fixture.txt', mimeType: 'text/plain', buffer: Buffer.from('隔离 TXT 替换内容') }); };
  await upload(); await checkDialog(); await page.keyboard.press('Escape');
  await alert.waitFor({ state: 'detached' }); await focused(file);
  assert.equal(writes.length, before, 'danger Escape never uploads');
  assert.equal(await content.inputValue(), '取消必须保留这份尚未保存的输入。');
  await upload(); await checkDialog();
  const uploaded = page.waitForResponse((response) => response.url() === base + '/api/file-sandbox/chapter' && response.request().method() === 'POST');
  await confirm.press('Enter'); assert.equal((await uploaded).status(), 200);
  await alert.waitFor({ state: 'detached' }); await focused(file);
  await page.waitForFunction(() => document.querySelector('.modal textarea')?.value === '隔离 TXT 替换内容');
  assert.equal(writes.filter((url) => url === '/api/file-sandbox/chapter').length, 1);
  await close.click(); await checkDialog(); await confirm.press('Enter');
  await modal.waitFor({ state: 'detached' }); await focused(open);
  const after = await (await fetch(base + '/api/projects/' + project.id)).json();
  assert.equal(after.chapters.length, project.chapters.length, 'discard never persists a chapter');
  assert.deepEqual(errors, [], 'no unexpected browser errors'); assert.deepEqual(failures, [], 'no failed local requests');
  console.log('PASS: AppDialog initial Cancel, title/description, bidirectional Tab trap, nested Modal Escape/Enter cancellation, danger cancel no upload, keyboard upload confirmation focus restore, outer Modal restore and no chapter persistence.');
} catch (error) {
  if (browser) for (const context of browser.contexts()) for (const page of context.pages()) {
    console.error('Dialog structure diagnostics:', await page.evaluate(() => ({
      path: location.pathname,
      dialogs: [...document.querySelectorAll('[role="dialog"], [role="alertdialog"]')].map((element) => ({ role: element.getAttribute('role'), title: document.getElementById(element.getAttribute('aria-labelledby'))?.textContent,
        labels: [...element.querySelectorAll('label')].map((label) => label.childNodes[0]?.textContent), textareas: element.querySelectorAll('textarea').length })),
      focused: document.activeElement?.tagName,
    })));
  }
  throw error;
} finally {
  if (browser) await browser.close();
  if (server && server.exitCode === null && !server.killed) { const exited = once(server, 'exit'); server.kill(); await exited; }
  fs.rmSync(temporary, { recursive: true, force: true });
}
