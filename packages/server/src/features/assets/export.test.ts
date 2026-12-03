import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import http from 'node:http';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import express from 'express';
import yauzl from 'yauzl';
import sharp from 'sharp';
import { assetsService } from './assets.js';
import { exportSelectedAssets, safeAssetSegment } from './export.js';
import { projectsService } from '../projects/projects.js';
import { createProject } from '../projects/defaults.js';
import { Store } from '../projects/store.js';
import { installHttpPolicy, installHttpFallbacks } from '../../core/http.js';
import type { ServiceContext } from '../../core/context.js';
import type { Asset } from '../../../../../shared/types.js';

function asset(changes: Partial<Asset> = {}): Asset {
  return { id: randomUUID(), name: 'note.md', content: '正文\r\n é ', category: 'world', size: 0, createdAt: '', ...changes };
}
async function unzip(bytes: Buffer): Promise<Map<string, Buffer>> {
  return new Promise((resolve, reject) => {
    yauzl.fromBuffer(bytes, { lazyEntries: true }, (error, zip) => {
      if (error || !zip) return reject(error);
      const files = new Map<string, Buffer>();
      zip.on('error', reject);
      zip.on('end', () => resolve(files));
      zip.on('entry', entry => {
        assert.ok(!files.has(entry.fileName));
        zip.openReadStream(entry, (error, stream) => {
          if (error || !stream) return reject(error);
          const chunks: Buffer[] = [];
          stream.on('data', chunk => chunks.push(chunk));
          stream.on('error', reject);
          stream.on('end', () => { files.set(entry.fileName, Buffer.concat(chunks)); zip.readEntry(); });
        });
      });
      zip.readEntry();
    });
  });
}
function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asset-export-'));
  const store = new Store(dir);
  store.projects = [createProject('中文 / "\r\nBook'), createProject('other')];
  const project = store.projects[0];
  project.assets = [];
  fs.mkdirSync(path.join(dir, 'uploads'), { recursive: true });
  return { dir, store, project, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}
test('ZIP includes all independent groups, stable safe NFC names and exact current UTF8 text', async () => {
  const f = fixture();
  try {
    f.project.worldStages = ['A/B', 'a\\b', '未分组', 'empty', 'e\u0301', 'é'].map(name => ({ id: randomUUID(), name }));
    const a = asset({ name: '../CON.md', worldStageId: f.project.worldStages[0].id });
    const b = asset({ name: 'SAME.md', category: 'plot' });
    const c = asset({ name: 'same.md', category: 'characters' });
    const d = asset({ name: 'same (2).md' });
    const omitted = asset({ content: 'NOT_SELECTED' });
    f.project.assets = [a, b, c, d, omitted];
    const before = JSON.stringify(f.project);
    const files = await unzip(await exportSelectedAssets(f.project, f.dir, [d.id, c.id, b.id, a.id]));
    assert.deepEqual([...files.keys()].filter(n => n.endsWith('/')), ['未分组/', 'A_B/', 'a_b (2)/', '未分组 (2)/', 'empty/', 'é/', 'é (2)/']);
    assert.deepEqual(files.get('A_B/.._CON.md'), Buffer.from(a.content));
    assert.deepEqual(files.get('未分组/SAME.md'), Buffer.from(b.content));
    assert.deepEqual(files.get('未分组/same (2).md'), Buffer.from(c.content));
    assert.deepEqual(files.get('未分组/same (2) (2).md'), Buffer.from(d.content));
    assert.equal(JSON.stringify(f.project), before);
    const again = await unzip(await exportSelectedAssets(f.project, f.dir, [a.id, b.id, c.id, d.id]));
    assert.deepEqual([...again], [...files]);
    for (const name of ['CON', 'nul.txt', '.', '..', 'a:b\\c/d\0', 'x'.repeat(400), 'COM¹']) {
      const safe = safeAssetSegment(name);
      assert.doesNotMatch(safe, /[<>:"/\\|?*\u0000-\u001f]/);
      assert.ok(Buffer.byteLength(safe) <= 160);
      assert.doesNotMatch(safe, /[. ]$/);
      assert.doesNotMatch(safe, /^(con|nul|com¹)(?:\.|$)/i);
    }
  } finally { f.cleanup(); }
});
test('images use tenant files, shared sanitation and PNG extension, never metadata content or appended payload', async () => {
  const f = fixture();
  try {
    const image = asset({ name: 'photo.jpg', mime: 'image/jpeg', content: 'NOT_IMAGE_BYTES' });
    image.url = '/uploads/' + randomUUID() + '.jpg';
    const jpeg = await sharp({ create: { width: 2, height: 2, channels: 3, background: '#ff0000' } }).jpeg().toBuffer();
    fs.writeFileSync(path.join(f.dir, image.url), Buffer.concat([jpeg, Buffer.from('TRAILING_SECRET')]));
    f.project.assets = [image];
    const files = await unzip(await exportSelectedAssets(f.project, f.dir, [image.id]));
    const bytes = files.get('未分组/photo.png')!;
    assert.equal((await sharp(bytes).metadata()).format, 'png');
    assert.ok(!bytes.includes(Buffer.from('TRAILING_SECRET')));
    assert.ok(!bytes.includes(Buffer.from('NOT_IMAGE_BYTES')));
    assert.deepEqual(await sharp(bytes).raw().toBuffer(), await sharp(jpeg).raw().toBuffer());
  } finally { f.cleanup(); }
});
test('all-or-nothing rejects duplicates, foreign IDs, missing and unsafe image paths', async () => {
  const f = fixture();
  try {
    const a = asset();
    const foreign = asset();
    f.project.assets = [a];
    f.store.projects[1].assets = [foreign];
    await assert.rejects(exportSelectedAssets(f.project, f.dir, [a.id, a.id.toUpperCase()]), { code: 'ASSET_EXPORT_DUPLICATE_IDS', status: 400 });
    await assert.rejects(exportSelectedAssets(f.project, f.dir, [a.id, foreign.id]), { code: 'ASSET_EXPORT_ASSET_NOT_FOUND', status: 404 });
    const image = asset({ mime: 'image/png', url: '/uploads/' + randomUUID() + '.png' });
    f.project.assets.push(image);
    await assert.rejects(exportSelectedAssets(f.project, f.dir, [a.id, image.id]), { code: 'UPLOAD_NOT_FOUND', status: 404 });
    for (const url of ['https://evil.test/a.png', '/uploads/../a.png', '/uploads/%2e%2e/x.png', '/uploads/' + randomUUID() + '.svg', '/uploads/' + randomUUID() + '.png?x', 'C:\\secret.png']) {
      image.url = url;
      await assert.rejects(exportSelectedAssets(f.project, f.dir, [image.id]), { code: 'ASSET_EXPORT_UNSAFE_IMAGE', status: 422 });
    }
    image.url = '/uploads/' + randomUUID() + '.png';
    fs.mkdirSync(path.join(f.dir, image.url));
    await assert.rejects(exportSelectedAssets(f.project, f.dir, [image.id]), { code: 'UPLOAD_UNSAFE', status: 422 });
  } finally { f.cleanup(); }
});
test('actual UTF8 perfile and total limits ignore stale size metadata, exact 32 MiB allowed', async () => {
  const f = fixture();
  try {
    const a = asset({ content: 'é'.repeat(1024 * 1024) });
    f.project.assets = Array.from({ length: 16 }, () => asset({ content: a.content, size: 1 }));
    assert.ok((await exportSelectedAssets(f.project, f.dir, f.project.assets.map(a => a.id))).length);
    f.project.assets.push(asset({ content: 'x' }));
    await assert.rejects(exportSelectedAssets(f.project, f.dir, f.project.assets.map(a => a.id)), { status: 413, code: 'ASSET_EXPORT_TOO_LARGE' });
    f.project.assets = [asset({ content: a.content + 'x' })];
    await assert.rejects(exportSelectedAssets(f.project, f.dir, [f.project.assets[0].id]), { status: 413, code: 'ASSET_EXPORT_FILE_TOO_LARGE' });
    const image = asset({ mime: 'image/png', url: '/uploads/' + randomUUID() + '.png' });
    f.project.assets = [image];
    fs.writeFileSync(path.join(f.dir, image.url!), Buffer.alloc(16 * 1024 * 1024 + 1));
    await assert.rejects(exportSelectedAssets(f.project, f.dir, [image.id]), { status: 422, code: 'UPLOAD_UNSAFE' });
  } finally { f.cleanup(); }
});
test('HTTP endpoint retains CSRF/project middleware, strict body, attachment headers and no mutations', async () => {
  const f = fixture();
  const app = express();
  const context = { dir: f.dir, store: f.store, platformRuntime: { csrfToken: 'test-token', assertProjectIdle() {} } } as unknown as ServiceContext;
  installHttpPolicy(app, context, 3001);
  projectsService.register(app, context);
  assetsService.register(app, context);
  installHttpFallbacks(app, f.dir, { serveWeb: false });
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const address = server.address() as { port: number };
  const a = asset(); f.project.assets.push(a);
  const request = (body: unknown, token = 'test-token', id = f.project.id): Promise<Response> => new Promise((resolve, reject) => {
    const req = http.request({ hostname: '127.0.0.1', port: address.port, path: '/api/projects/' + id + '/assets/export', method: 'POST', headers: { host: '127.0.0.1:3001', 'content-type': 'application/json', 'X-Platform-CSRF': token } }, res => {
      const chunks: Buffer[] = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => resolve(new Response(Buffer.concat(chunks), { status: res.statusCode, headers: res.headers as Record<string, string> })));
      res.on('error', reject);
    });
    req.on('error', reject);
    req.end(JSON.stringify(body));
  });
  try {
    const before = JSON.stringify(f.project);
    assert.equal((await request({ ids: [a.id] }, '')).status, 403);
    for (const body of [{ ids: [] }, { ids: ['bad'] }, { ids: [a.id], extra: true }, { ids: Array(101).fill(a.id) }, {}]) {
      const response = await request(body); assert.equal(response.status, 400); assert.equal((await response.json()).code, 'INVALID_INPUT');
    }
    assert.equal((await request({ ids: [a.id] }, 'test-token', randomUUID())).status, 404);
    const response = await request({ ids: [a.id] });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'application/zip');
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.match(response.headers.get('content-disposition')!, /^attachment; filename="assets.zip"; filename\*=UTF-8''/);
    assert.equal((await unzip(Buffer.from(await response.arrayBuffer()))).get('未分组/note.md')?.toString(), a.content);
    assert.equal(JSON.stringify(f.project), before);
    f.project.run = { status: 'running' } as NonNullable<typeof f.project.run>;
    assert.equal((await request({ ids: [a.id] })).status, 409);
  } finally { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); f.cleanup(); }
});

test('snapshot remains consistent across async image reading; concurrency and abort fail closed', async () => {
  const f = fixture();
  try {
    const image = asset({ name: 'image.png', mime: 'image/png', url: '/uploads/' + randomUUID() + '.png' });
    const text = asset({ name: 'before.md', content: 'before' });
    const png = await sharp({ create: { width: 2, height: 2, channels: 3, background: '#00ff00' } }).png().toBuffer();
    fs.writeFileSync(path.join(f.dir, image.url!), png);
    f.project.assets = [image, text];
    const first = exportSelectedAssets(f.project, f.dir, [image.id, text.id]);
    const second = exportSelectedAssets(f.project, f.dir, [image.id]);
    await assert.rejects(exportSelectedAssets(f.project, f.dir, [image.id]), { status: 429, code: 'ASSET_EXPORT_BUSY' });
    text.name = 'after.md'; text.content = 'after';
    const [bytes] = await Promise.all([first, second]);
    assert.equal((await unzip(bytes)).get('未分组/before.md')?.toString(), 'before');
    const controller = new AbortController(); controller.abort();
    await assert.rejects(exportSelectedAssets(f.project, f.dir, [text.id], controller.signal), { status: 499, code: 'ASSET_EXPORT_ABORTED' });
    assert.ok((await exportSelectedAssets(f.project, f.dir, [text.id])).length);
  } finally { f.cleanup(); }
});

test('symlink files and junction upload directories cannot export outside tenant', async (t) => {
  const f = fixture();
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'asset-export-outside-'));
  try {
    const image = asset({ mime: 'image/png', url: '/uploads/' + randomUUID() + '.png' });
    f.project.assets = [image];
    const target = path.join(outside, path.basename(image.url!));
    fs.writeFileSync(target, 'SECRET');
    try { fs.symlinkSync(target, path.join(f.dir, image.url!)); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EPERM') throw error; t.diagnostic('File symlink requires Windows privilege; root junction case still covered.'); }
    if (fs.existsSync(path.join(f.dir, image.url!))) {
      await assert.rejects(exportSelectedAssets(f.project, f.dir, [image.id]), { status: 422, code: 'UPLOAD_UNSAFE' });
      fs.unlinkSync(path.join(f.dir, image.url!));
    }
    fs.rmdirSync(path.join(f.dir, 'uploads'));
    fs.symlinkSync(outside, path.join(f.dir, 'uploads'), process.platform === 'win32' ? 'junction' : 'dir');
    await assert.rejects(exportSelectedAssets(f.project, f.dir, [image.id]), { status: 422, code: 'ASSET_EXPORT_UNSAFE_IMAGE' });
    fs.unlinkSync(path.join(f.dir, 'uploads'));
  } finally { f.cleanup(); fs.rmSync(outside, { recursive: true, force: true }); }
});
