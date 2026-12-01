import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { ModelSecretStore, SecretStore } from './secrets.js';

function fixture(t: test.TestContext) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'novel-secret-test-'));
  const previous = [process.env.MODEL_SECRETS_KEY, process.env.PLATFORM_SECRETS_KEY];
  process.env.MODEL_SECRETS_KEY = 'fixture-model-key';
  process.env.PLATFORM_SECRETS_KEY = 'fixture-platform-key';
  t.after(() => {
    for (const [i, name] of ['MODEL_SECRETS_KEY', 'PLATFORM_SECRETS_KEY'].entries()) {
      if (previous[i] === undefined) delete process.env[name];
      else process.env[name] = previous[i];
    }
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}
const variants = [
  { name: 'model', create: (dir: string) => new ModelSecretStore(dir), env: 'MODEL_SECRETS_KEY' },
  { name: 'platform', create: (dir: string) => new SecretStore(dir), env: 'PLATFORM_SECRETS_KEY' },
];
for (const variant of variants) {
  for (const operation of ['writeFileSync', 'fsyncSync'] as const) {
    test(variant.name + ' ' + operation + ' failure preserves committed state and cleans owned temp', (t) => {
      const dir = fixture(t),
        store = variant.create(dir);
      store.set('id', 'old');
      const file = path.join(dir, variant.name + '-secrets.enc'),
        before = fs.readFileSync(file);
      t.mock.method(fs, operation, () => {
        throw new Error('fixture IO failure');
      });
      assert.throws(() => store.set('id', 'new'), /fixture IO failure/);
      assert.throws(() => store.delete('id'), /fixture IO failure/);
      assert.equal(store.get('id'), 'old');
      assert.deepEqual(fs.readFileSync(file), before);
      assert.deepEqual(fs.readdirSync(dir), [path.basename(file)]);
    });
  }
  test(variant.name + ' exclusive temp collision never overwrites or removes existing file', (t) => {
    const dir = fixture(t),
      store = variant.create(dir);
    store.set('id', 'old');
    const file = path.join(dir, variant.name + '-secrets.enc'),
      before = fs.readFileSync(file);
    const uuid = '00000000-0000-4000-8000-000000000000';
    t.mock.method(crypto, 'randomUUID', () => uuid);
    const collision = file + '.' + uuid + '.tmp';
    fs.writeFileSync(collision, 'untouched');
    assert.throws(() => store.set('id', 'new'), { code: 'EEXIST' });
    assert.equal(fs.readFileSync(collision, 'utf8'), 'untouched');
    assert.equal(store.get('id'), 'old');
    assert.deepEqual(fs.readFileSync(file), before);
  });
  test(variant.name + ' oversized regular files are rejected before reading', (t) => {
    const dir = fixture(t),
      file = path.join(dir, variant.name + '-secrets.enc');
    fs.writeFileSync(file, JSON.stringify({ version: 1, entries: {} }) + ' '.repeat(8 * 1024 * 1024));
    const read = t.mock.method(fs, 'readSync');
    assert.throws(() => variant.create(dir), /大小限制/);
    assert.equal(read.mock.callCount(), 0);
  });
  test(variant.name + ' hardlinked ciphertext is rejected', (t) => {
    const dir = fixture(t),
      store = variant.create(dir);
    store.set('id', 'old');
    const file = path.join(dir, variant.name + '-secrets.enc');
    fs.linkSync(file, path.join(dir, 'hardlink'));
    assert.throws(() => variant.create(dir));
    assert.throws(() => store.set('id', 'new'));
    assert.equal(store.get('id'), 'old');
  });
  test(variant.name + ' prototype-shaped identifiers are ordinary own entries', (t) => {
    const dir = fixture(t),
      store = variant.create(dir);
    assert.equal(store.delete('toString'), false);
    store.set('__proto__', 'secret');
    assert.equal(variant.create(dir).get('__proto__'), 'secret');
    assert.equal(store.delete('__proto__'), true);
  });
  test(variant.name + ' publishes only after rename; failed set/delete preserve disk and memory', (t) => {
    const dir = fixture(t),
      store = variant.create(dir);
    store.set('id', 'old');
    const file = path.join(dir, variant.name + '-secrets.enc'),
      before = fs.readFileSync(file);
    const rename = t.mock.method(fs, 'renameSync', () => {
      throw new Error('fixture rename failure');
    });
    assert.throws(() => store.set('id', 'new'), /fixture rename failure/);
    assert.equal(store.get('id'), 'old');
    assert.throws(() => store.set('new-id', 'new'), /fixture rename failure/);
    assert.equal(store.get('new-id'), undefined);
    assert.throws(() => store.delete('id'), /fixture rename failure/);
    assert.equal(store.get('id'), 'old');
    assert.deepEqual(fs.readFileSync(file), before);
    assert.deepEqual(fs.readdirSync(dir), [path.basename(file)]);
    rename.mock.restore();
    assert.equal(variant.create(dir).get('id'), 'old');
  });
  test(variant.name + ' v1 AES-GCM compatibility and wrong key rejection', (t) => {
    const dir = fixture(t),
      file = path.join(dir, variant.name + '-secrets.enc');
    const key = crypto.createHash('sha256').update(process.env[variant.env]!).digest();
    const iv = Buffer.alloc(12, 3),
      cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(Buffer.from(variant.name === 'model' ? 'model:id' : 'id'));
    const data = Buffer.concat([cipher.update('legacy-secret'), cipher.final()]);
    fs.writeFileSync(
      file,
      JSON.stringify({
        version: 1,
        entries: {
          id: {
            iv: iv.toString('base64'),
            tag: cipher.getAuthTag().toString('base64'),
            data: data.toString('base64'),
          },
        },
      }),
    );
    const store = variant.create(dir);
    assert.equal(store.get('id'), 'legacy-secret');
    store.set('another', '新秘密');
    assert.equal(variant.create(dir).get('another'), '新秘密');
    const before = fs.readFileSync(file);
    process.env[variant.env] = 'wrong-key';
    assert.throws(() => variant.create(dir), /无法解密/);
    assert.deepEqual(fs.readFileSync(file), before);
  });
  test(variant.name + ' rejects malformed schema and oversized files without rewriting', (t) => {
    const dir = fixture(t),
      file = path.join(dir, variant.name + '-secrets.enc');
    for (const source of [
      '{',
      'null',
      '{"version":1,"entries":[]}',
      '{"version":1,"entries":{},"extra":1}',
      '{"version":1,"entries":{"x":{"iv":"!","tag":"!","data":"!"}}}',
      ' '.repeat(8 * 1024 * 1024 + 1),
    ]) {
      fs.writeFileSync(file, source);
      assert.throws(() => variant.create(dir));
      assert.equal(fs.statSync(file).size, Buffer.byteLength(source));
    }
    fs.unlinkSync(file);
    fs.mkdirSync(file);
    assert.throws(() => variant.create(dir));
  });
  test(variant.name + ' uses private unique exclusive temps and fsync, ignoring stale fixed temp', (t) => {
    const dir = fixture(t),
      file = path.join(dir, variant.name + '-secrets.enc');
    fs.writeFileSync(file + '.tmp', 'untouched');
    const open = t.mock.method(fs, 'openSync'),
      sync = t.mock.method(fs, 'fsyncSync');
    variant.create(dir).set('id', 'secret');
    assert.equal(fs.readFileSync(file + '.tmp', 'utf8'), 'untouched');
    assert.ok(open.mock.calls.some((call) => call.arguments[1] === 'wx' && call.arguments[2] === 0o600));
    assert.ok(sync.mock.callCount() > 0);
  });
  test(
    variant.name + ' rejects symlink read and replacement',
    { skip: process.platform === 'win32' },
    (t) => {
      const dir = fixture(t),
        store = variant.create(dir);
      store.set('id', 'old');
      const file = path.join(dir, variant.name + '-secrets.enc'),
        target = path.join(dir, 'target');
      fs.renameSync(file, target);
      fs.symlinkSync(target, file);
      assert.throws(() => variant.create(dir));
      const before = fs.readFileSync(target);
      assert.throws(() => store.set('id', 'new'));
      assert.equal(store.get('id'), 'old');
      assert.deepEqual(fs.readFileSync(target), before);
    },
  );
  test(variant.name + ' persisted files are private', { skip: process.platform === 'win32' }, (t) => {
    const dir = fixture(t);
    variant.create(dir).set('id', 'secret');
    assert.equal(fs.statSync(path.join(dir, variant.name + '-secrets.enc')).mode & 0o777, 0o600);
  });
}
test('model missing/invalid local key cannot silently replace an existing key or encrypted store', (t) => {
  const dir = fixture(t);
  delete process.env.MODEL_SECRETS_KEY;
  const file = path.join(dir, 'model-secrets.enc'),
    key = path.join(dir, 'model-secrets.key');
  const store = new ModelSecretStore(dir);
  store.set('id', 'secret');
  assert.equal(new ModelSecretStore(dir).get('id'), 'secret');
  fs.unlinkSync(key);
  assert.throws(() => new ModelSecretStore(dir));
  assert.equal(fs.existsSync(key), false);
  fs.writeFileSync(key, 'invalid');
  const before = fs.readFileSync(file);
  assert.throws(() => new ModelSecretStore(dir));
  assert.equal(fs.readFileSync(key, 'utf8'), 'invalid');
  assert.deepEqual(fs.readFileSync(file), before);
});
test('local model key creation failure cannot publish an incomplete key', (t) => {
  const dir = fixture(t);
  delete process.env.MODEL_SECRETS_KEY;
  t.mock.method(fs, 'fsyncSync', () => {
    throw new Error('fixture fsync failure');
  });
  assert.throws(() => new ModelSecretStore(dir), /fixture fsync failure/);
  assert.deepEqual(fs.readdirSync(dir), []);
});
test('local model key rejects linked files', { skip: process.platform === 'win32' }, (t) => {
  const dir = fixture(t);
  delete process.env.MODEL_SECRETS_KEY;
  const key = path.join(dir, 'model-secrets.key'),
    target = path.join(dir, 'key-target');
  fs.writeFileSync(target, Buffer.alloc(32, 1).toString('base64'));
  fs.symlinkSync(target, key);
  assert.throws(() => new ModelSecretStore(dir));
  fs.unlinkSync(key);
  fs.linkSync(target, key);
  assert.throws(() => new ModelSecretStore(dir));
});
test('local model key is private', { skip: process.platform === 'win32' }, (t) => {
  const dir = fixture(t);
  delete process.env.MODEL_SECRETS_KEY;
  new ModelSecretStore(dir);
  assert.equal(fs.statSync(path.join(dir, 'model-secrets.key')).mode & 0o777, 0o600);
});
test('platform without key remains memory-only and leaves existing disk untouched', (t) => {
  const dir = fixture(t),
    file = path.join(dir, 'platform-secrets.enc');
  fs.writeFileSync(file, 'not inspected in memory-only mode');
  delete process.env.PLATFORM_SECRETS_KEY;
  const store = new SecretStore(dir);
  assert.equal(store.persistent, false);
  store.set('id', 'secret');
  assert.equal(store.get('id'), 'secret');
  assert.equal(store.has('id'), true);
  assert.equal(new SecretStore(dir).get('id'), undefined);
  assert.equal(store.delete('id'), true);
  assert.equal(fs.readFileSync(file, 'utf8'), 'not inspected in memory-only mode');
});
