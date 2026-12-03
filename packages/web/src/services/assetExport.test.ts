import assert from 'node:assert/strict';
import test from 'node:test';
import { api, ApiError, resetApiSession, downloadBlob } from './api';
import { assetArchiveName, exportSelectedAssets } from './assetExport';

test('ZIP title strips controls, bidi and path characters, trims dots and bounds UTF-8 bytes', () => {
  assert.equal(assetArchiveName('  bad/\u0000\n\u202e:name... '), 'bad_____name-assets.zip');
  assert.equal(assetArchiveName('... '), '_-assets.zip');
  const long = assetArchiveName('章😀'.repeat(100));
  const title = long.slice(0, -'-assets.zip'.length);
  assert.ok(new TextEncoder().encode(title).length <= 160);
  assert.equal(title.includes('\ufffd'), false);
  assert.equal(assetArchiveName('e\u0301'), 'é-assets.zip');
});

const path = '/api/projects/p/assets/export';
const zip = () => new Response(new Uint8Array([80, 75, 3, 4, 0, 255]), { headers: { 'Content-Type': 'application/zip' } });
function mock(reply: (url: string, init: RequestInit) => Response | Promise<Response>) {
  resetApiSession();
  const old = globalThis.fetch;
  const calls: { url: string; init: RequestInit }[] = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input);
    calls.push({ url, init });
    if (url === '/api/platforms/session') return Response.json({ csrfToken: 'platform' });
    return reply(url, init);
  };
  return { calls, restore() { globalThis.fetch = old; resetApiSession(); } };
}

test('selected ZIP POST preserves bytes, selection and both existing CSRF domains', async () => {
  const m = mock((url, init) => {
    if (url === '/api/auth/session') return Response.json({ authenticated: true, csrfToken: 'auth' });
    assert.equal(url, path);
    const headers = new Headers(init.headers);
    assert.equal(headers.get('X-Platform-CSRF'), 'platform');
    assert.equal(headers.get('x-csrf-token'), 'auth');
    assert.equal(headers.get('X-Requested-With'), 'XMLHttpRequest');
    assert.equal(headers.get('Content-Type'), 'application/json');
    assert.equal(headers.get('Accept'), 'application/zip');
    assert.equal(init.credentials, 'same-origin');
    assert.equal(init.method, 'POST');
    assert.deepEqual(JSON.parse(String(init.body)), { ids: ['a', 'b'] });
    return zip();
  });
  try {
    await api('/auth/session');
    const ids = ['a', 'b'];
    let saved: Blob | undefined;
    await exportSelectedAssets('p', 'Title', ids, new AbortController().signal, () => true, (name, blob) => {
      assert.equal(name, 'Title-assets.zip'); saved = blob;
    });
    assert.deepEqual([...new Uint8Array(await saved!.arrayBuffer())], [80, 75, 3, 4, 0, 255]);
    assert.deepEqual(ids, ['a', 'b']);
  } finally { m.restore(); }
});

for (const status of [400, 401, 403, 413, 500]) test('ZIP JSON error ' + status + ' is surfaced without POST replay', async () => {
  const old = globalThis.window;
  globalThis.window = { dispatchEvent: () => true } as unknown as Window & typeof globalThis;
  const m = mock(() => Response.json({ error: 'export rejected', code: 'EXPORT_REJECTED' }, { status }));
  try {
    await assert.rejects(exportSelectedAssets('p', 'Title', ['a'], new AbortController().signal, () => true, () => assert.fail('no download')),
      (e: unknown) => e instanceof ApiError && e.status === status && e.code === 'EXPORT_REJECTED');
    assert.equal(m.calls.filter(c => c.url === path).length, 1);
    assert.equal(m.calls.some(c => c.url === '/api/auth/refresh'), false);
  } finally { m.restore(); globalThis.window = old; }
});

for (const reason of ['project', 'identity', 'abort']) test('pending ZIP is discarded on ' + reason + ' change', async () => {
  let release!: (r: Response) => void;
  let started!: () => void;
  const ready = new Promise<void>(r => { started = r; });
  const m = mock(() => { started(); return new Promise<Response>(r => { release = r; }); });
  const controller = new AbortController();
  let current = true;
  let saved = false;
  try {
    const pending = exportSelectedAssets('p', 'Title', ['a'], controller.signal, () => current, () => { saved = true; });
    await ready;
    if (reason === 'identity') resetApiSession();
    else if (reason === 'abort') controller.abort();
    else current = false;
    release(zip());
    if (reason === 'project') await pending;
    else await assert.rejects(pending);
    assert.equal(saved, false);
  } finally { m.restore(); }
});

test('empty selection does not request and successful non-ZIP response cannot download', async () => {
  const m = mock(() => Response.json({ unexpected: true }));
  try {
    const save = () => assert.fail('no download');
    await exportSelectedAssets('p', 'Title', [], new AbortController().signal, () => true, save);
    assert.equal(m.calls.length, 0);
    await assert.rejects(exportSelectedAssets('p', 'Title', ['a'], new AbortController().signal, () => true, save));
  } finally { m.restore(); }
});

test('blob download sanitizes filename and schedules object URL cleanup', () => {
  const oldDocument = globalThis.document, oldCreate = URL.createObjectURL, oldRevoke = URL.revokeObjectURL;
  const oldTimeout = globalThis.setTimeout;
  let cleanup!: () => void;
  let clicked = false, revoked = '';
  const anchor = { href: '', download: '', click() { clicked = true; } };
  globalThis.document = { createElement: () => anchor } as unknown as Document;
  URL.createObjectURL = () => 'blob:test'; URL.revokeObjectURL = value => { revoked = value; };
  globalThis.setTimeout = ((fn: () => void) => { cleanup = fn; return 1; }) as unknown as typeof setTimeout;
  try {
    downloadBlob('a/b:?.zip', new Blob(['zip']));
    assert.equal(anchor.download, 'a_b__.zip'); assert.equal(clicked, true);
    cleanup(); assert.equal(revoked, 'blob:test');
  } finally {
    globalThis.document = oldDocument; URL.createObjectURL = oldCreate; URL.revokeObjectURL = oldRevoke; globalThis.setTimeout = oldTimeout;
  }
});
