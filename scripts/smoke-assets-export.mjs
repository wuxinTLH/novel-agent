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
import yauzl from 'yauzl';

// Run only AFTER both production builds finish: node scripts/smoke-assets-export.mjs
// Copied app root outside hidden directories prevents repository .env discovery.
// Fresh JSON data, allowlisted environment, isolated browser; no models/paid APIs.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'novel-assets-export-'));
const data = path.join(temporary, 'data');
const screenshots = path.join(root, '.tmp-build', 'assets-export-ui');
let server;
let browser;

async function unzip(buffer) {
  return new Promise((resolve, reject) => {
    yauzl.fromBuffer(buffer, { lazyEntries: true }, (error, zip) => {
      if (error || !zip) return reject(error || new Error('ZIP missing'));
      const entries = new Map();
      zip.on('error', reject);
      zip.on('end', () => resolve(entries));
      zip.on('entry', (entry) => {
        if (entries.has(entry.fileName)) return reject(new Error('Duplicate ZIP entry: ' + entry.fileName));
        zip.openReadStream(entry, (error, stream) => {
          if (error || !stream) return reject(error || new Error('ZIP stream missing'));
          const chunks = [];
          stream.on('error', reject);
          stream.on('data', (chunk) => chunks.push(chunk));
          stream.on('end', () => {
            entries.set(entry.fileName, Buffer.concat(chunks));
            zip.readEntry();
          });
        });
      });
      zip.readEntry();
    });
  });
}

try {
  fs.mkdirSync(screenshots, { recursive: true });
  fs.writeFileSync(path.join(temporary, 'package.json'), JSON.stringify({
    name: 'novel-agent', type: 'module', workspaces: ['packages/web', 'packages/server'],
  }));
  fs.cpSync(path.join(root, 'build'), path.join(temporary, 'build'), { recursive: true });
  fs.cpSync(path.join(root, 'dist'), path.join(temporary, 'dist'), { recursive: true });
  fs.symlinkSync(path.join(root, 'node_modules'), path.join(temporary, 'node_modules'),
    process.platform === 'win32' ? 'junction' : 'dir');
  fs.mkdirSync(data);
  const probe = createServer();
  probe.listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const port = probe.address().port;
  await new Promise((resolve) => probe.close(resolve));
  const base = 'http://127.0.0.1:' + port;
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    ['PATH', 'SYSTEMROOT', 'WINDIR', 'TEMP', 'TMP', 'HOME', 'USERPROFILE', 'LOCALAPPDATA'].includes(key.toUpperCase())));
  Object.assign(env, { PORT: String(port), DATA_DIR: data, NODE_ENV: 'production',
    MODEL_API_KEY: '', MODEL_SECRETS_KEY: '', PLATFORM_SECRETS_KEY: '' });
  server = spawn(process.execPath, [path.join(temporary, 'build/packages/server/src/index.js')],
    { cwd: temporary, env, stdio: 'ignore' });
  let ready = false;
  for (let attempt = 0; attempt < 300; attempt++) {
    try { ready = (await fetch(base + '/api/auth/session')).ok; } catch {}
    if (ready || server.exitCode !== null) break;
    await delay(100);
  }
  assert.ok(ready, 'isolated copied production server starts');
  const health = await (await fetch(base + '/api/health')).json();
  const csrf = health.platform.csrfToken;
  const json = async (endpoint, body) => {
    const response = await fetch(base + '/api' + endpoint, { method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Platform-CSRF': csrf }, body: JSON.stringify(body) });
    assert.ok(response.ok, endpoint + ': ' + response.status);
    return response.json();
  };
  let project = await json('/projects', { title: '资料打包隔离验收', genre: '科幻', description: '仅用于临时导出测试。' });
  const projectPath = '/projects/' + project.id;
  const stages = ['凡人阶段', '修仙阶段', '空阶段'];
  for (const name of stages) project = await json(projectPath + '/world-stages', { name });
  const stageId = (name) => project.worldStages.find((stage) => stage.name === name).id;
  const fixtures = [
    { name: '同名.md', content: '# 凡人甲\n中文内容 & <literal>', worldStageId: stageId(stages[0]) },
    { name: '同名.md', content: '# 凡人乙\n同目录同名不覆盖。', worldStageId: stageId(stages[0]) },
    { name: '同名.md', content: '# 修仙\n跨目录同名。', worldStageId: stageId(stages[1]) },
    { name: '同名.md', content: '# 未分组\n独立正文。' },
    { name: '不应导出.md', content: 'UNSELECTED-SENTINEL-NEVER-IN-ZIP', worldStageId: stageId(stages[1]) },
  ];
  const selectedIds = [];
  for (const [index, fixture] of fixtures.entries()) {
    const previous = new Set(project.assets.map((asset) => asset.id));
    project = await json(projectPath + '/assets', { category: 'world', ...fixture });
    const created = project.assets.find((asset) => !previous.has(asset.id));
    assert.ok(created);
    if (index !== fixtures.length - 1) selectedIds.push(created.id);
  }
  // Actual PNG upload uses the same scanner/sanitizer as users, not synthetic asset metadata.
  browser = await chromium.launch({ headless: true });
  const imagePage = await browser.newPage();
  const encoded = await imagePage.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 2; canvas.height = 2;
    const context = canvas.getContext('2d');
    context.fillStyle = '#aabbcc'; context.fillRect(0, 0, 2, 2);
    return canvas.toDataURL('image/png').split(',')[1];
  });
  await imagePage.close();
  const png = Buffer.from(encoded, 'base64');
  const form = new FormData();
  form.append('category', 'world');
  form.append('files', new Blob([png], { type: 'image/png' }), '地图.png');
  const uploaded = await fetch(base + '/api' + projectPath + '/assets/upload', {
    method: 'POST', headers: { 'X-Platform-CSRF': csrf }, body: form,
  });
  assert.equal(uploaded.status, 201, 'real PNG upload passes quarantine');
  project = await uploaded.json();
  const image = project.assets.find((asset) => asset.mime?.startsWith('image/'));
  assert.ok(image?.url);
  selectedIds.push(image.id);
  const storedImageResponse = await fetch(base + image.url);
  assert.ok(storedImageResponse.ok);
  const storedImage = Buffer.from(await storedImageResponse.arrayBuffer());
  assert.deepEqual(storedImage.subarray(0, 8), Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));

  const verifyZip = async (buffer) => {
    const entries = await unzip(buffer);
    const names = [...entries.keys()];
    assert.equal(new Set(names.map((name) => name.toLowerCase())).size, names.length, 'unique collision-safe names');
    for (const name of names) assert.ok(!name.startsWith('/') && !name.split('/').includes('..') && !name.includes('\\'), 'safe ZIP entry path');
    for (const folder of [...stages, '未分组']) assert.ok(entries.has(folder + '/'), 'all declared folders exist, including empty: ' + folder);
    const files = [...entries].filter(([name]) => !name.endsWith('/'));
    assert.equal(files.length, selectedIds.length, 'only selected files, no extra manifest/unselected asset');
    for (const fixture of fixtures.slice(0, -1)) {
      const matches = files.filter(([, bytes]) => bytes.equals(Buffer.from(fixture.content)));
      assert.equal(matches.length, 1, 'exact UTF-8 fixture content once');
      const folder = fixture.worldStageId ? project.worldStages.find((stage) => stage.id === fixture.worldStageId).name : '未分组';
      assert.ok(matches[0][0].startsWith(folder + '/'), 'content in its own group');
    }
    assert.equal(files.filter(([name]) => name.startsWith(stages[0] + '/')).length, 2, 'same-group duplicate filenames survive');
    assert.ok(!files.some(([name, bytes]) => name.includes('不应导出') || bytes.includes(Buffer.from('UNSELECTED-SENTINEL'))));
    const images = files.filter(([name]) => name.endsWith('.png'));
    assert.equal(images.length, 1);
    assert.ok(images[0][0].startsWith('未分组/'));
    assert.deepEqual(images[0][1], storedImage, 'export uses stored sanitized PNG bytes');
    return names;
  };
  const exportResponse = await fetch(base + '/api' + projectPath + '/assets/export', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Platform-CSRF': csrf },
    body: JSON.stringify({ ids: selectedIds }),
  });
  assert.equal(exportResponse.status, 200);
  assert.match(exportResponse.headers.get('content-type') || '', /application\/zip/);
  assert.match(exportResponse.headers.get('content-disposition') || '', /attachment/);
  const apiNames = await verifyZip(Buffer.from(await exportResponse.arrayBuffer()));

  const page = await browser.newPage({ viewport: { width: 1440, height: 1050 }, acceptDownloads: true });
  page.setDefaultTimeout(20000);
  const errors = [];
  const failedRequests = [];
  const downloads = [];
  const exportRequests = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  const optionalFontFailures = [];
  page.on('requestfailed', (request) => {
    const url = new URL(request.url());
    if (url.protocol === 'https:' && ['fonts.googleapis.com', 'fonts.gstatic.com'].includes(url.hostname)) optionalFontFailures.push(url.pathname);
    else failedRequests.push(url.pathname);
  });
  page.on('download', (download) => downloads.push(download));
  page.on('request', (request) => {
    if (request.url().endsWith('/assets/export')) exportRequests.push(request.postDataJSON());
  });
  await page.route('**/*', (route) => {
    const url = route.request().url();
    if (url.startsWith(base + '/') || url.startsWith('data:') || url.startsWith('blob:')) return route.continue();
    if (/^https:\/\/fonts\.(googleapis|gstatic)\.com\//.test(url)) return route.fulfill({ status: 200, contentType: 'text/css', body: '' });
    return route.abort();
  });
  await page.addInitScript((id) => {
    localStorage.setItem('novel-project', id);
    localStorage.setItem('novel-locale', 'zh-CN');
    localStorage.setItem('novel-theme', 'mtf');
  }, project.id);
  await page.goto(base + '/assets');
  const bulk = page.locator('.asset-bulk-toolbar');
  const exportButton = bulk.getByRole('button', { name: '批量下载', exact: true });
  await exportButton.waitFor();
  assert.equal(await exportButton.isDisabled(), true, 'zero-selection disabled');
  const tabs = page.locator('.world-stage-tabs');
  await tabs.getByRole('button', { name: /^空阶段/ }).click();
  assert.equal(await page.locator('.asset-row').count(), 0, 'empty group has no assets');
  assert.equal(await exportButton.isDisabled(), true, 'empty group with no selection disabled');
  await tabs.getByRole('button', { name: '全部阶段', exact: true }).click();
  const rows = page.locator('.asset-row');
  await rows.last().waitFor();
  assert.equal(await rows.count(), project.assets.length);
  for (const [index, asset] of project.assets.entries()) {
    if (selectedIds.includes(asset.id)) await rows.nth(index).getByRole('checkbox').check();
  }
  const assertSelected = async () => {
    assert.equal(await page.locator('.asset-row input[type=checkbox]:checked').count(), selectedIds.length);
    assert.equal(await exportButton.isDisabled(), false);
  };
  await assertSelected();
  // Hidden selected items must remain selected across stage filters.
  await tabs.getByRole('button', { name: /^凡人阶段/ }).click();
  assert.equal(await page.locator('.asset-row input[type=checkbox]:checked').count(), 2);
  await tabs.getByRole('button', { name: '全部阶段', exact: true }).click();
  await assertSelected();
  const downloadEvent = page.waitForEvent('download');
  await exportButton.click();
  const download = await downloadEvent;
  assert.match(download.suggestedFilename(), /\.zip$/i);
  assert.equal(await download.failure(), null);
  assert.deepEqual(await verifyZip(fs.readFileSync(await download.path())), apiNames);
  await assertSelected();
  assert.deepEqual([...exportRequests.at(-1).ids].sort(), [...selectedIds].sort());

  // One failed export is intercepted locally. No backend mutation or paid call occurs.
  const failureMessage = '隔离验收：导出失败，请重试';
  const countBeforeFailure = downloads.length;
  await page.route('**/api/projects/*/assets/export', (route) => route.fulfill({
    status: 503, contentType: 'application/json', body: JSON.stringify({ error: failureMessage }),
  }), { times: 1 });
  const failedResponse = page.waitForResponse((response) => response.url().endsWith('/assets/export') && response.status() === 503);
  await exportButton.click();
  await failedResponse;
  await page.getByText(failureMessage, { exact: true }).first().waitFor();
  await page.waitForFunction(() => [...document.querySelectorAll('.asset-bulk-toolbar button')].some((button) => button.textContent.includes('批量下载') && !button.disabled));
  await assertSelected();
  // A subsequent real download is an event-loop barrier and proves retry works with retained selection.
  const retryEvent = page.waitForEvent('download');
  await exportButton.click();
  const retry = await retryEvent;
  assert.equal(await retry.failure(), null);
  await verifyZip(fs.readFileSync(await retry.path()));
  assert.equal(downloads.length, countBeforeFailure + 1, 'failed request caused no download, only retry did');
  await assertSelected();

  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 1050 });
    await bulk.scrollIntoViewIfNeeded();
    const layout = await bulk.evaluate((element) => {
      const toolbar = element.getBoundingClientRect();
      const buttons = [...element.querySelectorAll('button')].map((button) => {
        const rect = button.getBoundingClientRect();
        return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
      });
      return { width: window.innerWidth, left: toolbar.left, right: toolbar.right,
        overflow: element.scrollWidth > element.clientWidth + 1, buttons };
    });
    assert.ok(layout.left >= -1 && layout.right <= width + 1 && !layout.overflow, 'toolbar fits/wraps at ' + width);
    for (const button of layout.buttons) assert.ok(button.left >= layout.left - 1 && button.right <= layout.right + 1);
    for (let i = 0; i < layout.buttons.length; i++) for (let j = i + 1; j < layout.buttons.length; j++) {
      const a = layout.buttons[i], b = layout.buttons[j];
      assert.ok(a.right <= b.left + 1 || b.right <= a.left + 1 || a.bottom <= b.top + 1 || b.bottom <= a.top + 1, 'toolbar buttons do not overlap');
    }
    await page.screenshot({ path: path.join(screenshots, 'width-' + width + '.png'), fullPage: true });
    await assertSelected();
  }
  const unexpectedErrors = errors.filter((message) =>
    !(message.includes('fonts.googleapis.com') && message.includes('Content Security Policy')) &&
    !message.includes('503 (Service Unavailable)'));
  assert.deepEqual(unexpectedErrors, [], 'no unexpected console or runtime errors');
  assert.deepEqual(failedRequests, [], 'no failed transport requests');
  const after = await (await fetch(base + '/api' + projectPath)).json();
  assert.deepEqual(after.assets, project.assets, 'exports never mutate assets');
  console.log('PASS: isolated production API + real UI ZIP downloads; selected-only UTF-8/PNG bytes, duplicate names, all stage/empty/未分组 folders; disabled empty selection; selection preserved across filters/success/failure/retry; failed export no download; 1440/390 toolbar bounds and non-overlap.');
  console.log('Optional external fonts blocked by production CSP: ' + optionalFontFailures.length);
  console.log('Screenshots: ' + screenshots);
} finally {
  if (browser) await browser.close();
  if (server && server.exitCode === null) {
    const exited = once(server, 'exit');
    server.kill();
    await exited;
  }
  // Only remove the unique directory created by this invocation. Never repository data.
  fs.rmSync(temporary, { recursive: true, force: true });
}
