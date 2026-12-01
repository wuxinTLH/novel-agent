import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { ZodError } from 'zod';
import { backupFull, restoreFull, validateBackup } from '../administration/maintenance.js';
import { createGlobalModelRegistry, isGlobalModelId } from './global-models.js';

const input = { name: 'Registry fixture', baseUrl: 'https://api.example.com/v1/', model: 'test-model' };
const sampleId = 'global-11111111-1111-4111-8111-111111111111';
const key = 'mock-initial-credential';
const nextKey = 'mock-replacement-credential';
const unavailable = { code: 'GLOBAL_MODEL_REGISTRY_UNAVAILABLE', status: 503 };

function fixture(t: TestContext) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'novel-global-models-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const dataDir = path.join(base, 'data');
  fs.mkdirSync(dataDir);
  const registryDir = path.join(dataDir, 'global-models');
  return { base, dataDir, registryDir, file: path.join(registryDir, 'model-secrets.enc'), registry: createGlobalModelRegistry(dataDir) };
}

test('missing registry reads create nothing; MODEL_API_KEY is never imported', (t) => {
  const { dataDir, registry } = fixture(t);
  const original = process.env.MODEL_API_KEY;
  process.env.MODEL_API_KEY = 'mock-env-credential';
  t.after(() => {
    if (original === undefined) delete process.env.MODEL_API_KEY;
    else process.env.MODEL_API_KEY = original;
  });
  assert.deepEqual(registry.list(), []);
  assert.deepEqual(registry.available(), []);
  assert.equal(registry.select(sampleId), undefined);
  assert.throws(() => registry.delete(sampleId), { code: 'GLOBAL_MODEL_NOT_FOUND' });
  assert.deepEqual(fs.readdirSync(dataDir), []);
  const profile = registry.save(input);
  assert.equal(profile.hasKey, false);
  assert.equal(registry.select(profile.id), undefined);
});

test('one encrypted entry and explicit key-free profile; independent readers see commits and revocations', (t) => {
  const { dataDir, file, registry } = fixture(t);
  const worker = createGlobalModelRegistry(dataDir);
  const profile = registry.save({ ...input, apiKey: key, temperature: 0.4 });
  assert.equal(isGlobalModelId(profile.id), true);
  assert.equal(isGlobalModelId(sampleId + '\n'), false);
  assert.equal(profile.scope, 'global');
  assert.equal(profile.baseUrl, 'https://api.example.com/v1');
  assert.equal(profile.hasKey, true);
  assert.equal(profile.temperature, 0.4);
  assert.equal(Object.hasOwn(profile, 'apiKey'), false);
  assert.equal(Object.hasOwn(profile, 'revision'), false);
  assert.deepEqual(worker.list(), [profile]);
  const encrypted = fs.readFileSync(file, 'utf8');
  for (const value of [profile.name, profile.baseUrl, profile.model, profile.id, key]) assert.equal(encrypted.includes(value), false);
  assert.equal(Object.keys(JSON.parse(encrypted).entries).length, 1);
  const old = worker.available()[0]!;
  assert.equal(old.apiKey, key);
  const disabled = registry.save({ ...input, enabled: false, apiKey: key });
  old.assertCurrent();
  assert.equal(worker.select(disabled.id), undefined);
  assert.deepEqual(worker.list().map(({ enabled }) => enabled), [true, false]);
  assert.equal(worker.available().length, 1);
  registry.save({ apiKey: nextKey }, profile.id);
  assert.throws(old.assertCurrent, { code: 'GLOBAL_MODEL_CHANGED', retryable: false });
  const current = worker.select(profile.id)!;
  assert.equal(current.apiKey, nextKey);
  current.assertCurrent();
  registry.save({ enabled: false }, profile.id);
  assert.throws(current.assertCurrent, { code: 'GLOBAL_MODEL_CHANGED' });
  assert.equal(worker.select(profile.id), undefined);
  registry.save({ enabled: true }, profile.id);
  const beforeDelete = worker.select(profile.id)!;
  registry.delete(profile.id);
  assert.throws(beforeDelete.assertCurrent, { code: 'GLOBAL_MODEL_CHANGED' });
  assert.equal(worker.select(profile.id), undefined);
  registry.delete(disabled.id);
  assert.deepEqual(worker.list(), []);
  assert.equal(fs.existsSync(file), true);
});

test('strict HTTPS URLs, runtime options, compatible clears and replacement credentials', (t) => {
  const { dataDir, registry } = fixture(t);
  for (const baseUrl of [
    'http://api.example.com', 'https://name@api.example.com', 'https://@api.example.com',
    'https://api.example.com/?', 'https://api.example.com/#', 'https://api.example.com/?key=secret',
    'https://127.0.0.1', 'https://0x7f000001', 'https://[::1]', 'https://169.254.169.254',
    'https://100.64.0.10', 'https://foo.localhost', 'https://metadata.google.internal',
    'https://api.example.com/' + '中'.repeat(1000),
  ]) assert.throws(() => registry.save({ ...input, baseUrl }), ZodError);
  for (const extra of [{ scope: 'tenant' }, { mode: 'demo' }, { hasKey: true }, { apiKey: 'bad\r\nkey' },
    { enabled: 'yes' }, { timeoutMs: Infinity }, { maxOutputTokens: 10_001, contextWindow: 10_000 },
    { maxEstimatedCostPerCall: 1 }, { protocol: 'anthropic-messages', temperature: 1.1 }])
    assert.throws(() => registry.save({ ...input, ...extra }), ZodError);
  assert.deepEqual(fs.readdirSync(dataDir), []);
  const { id } = registry.save({ ...input, apiKey: key, inputPricePerMillion: 1, outputPricePerMillion: 2, maxEstimatedCostPerCall: 1 });
  assert.throws(() => registry.save({ id: sampleId }, id), ZodError);
  assert.throws(() => registry.save({ clearKey: true, apiKey: nextKey }, id), ZodError);
  assert.throws(() => registry.save({ clearInputPrice: true }, id), ZodError);
  const moved = { baseUrl: 'https://other.example.com/v1' };
  for (const patch of [moved, { ...moved, apiKey: key }, { ...moved, clearKey: true }, { protocol: 'responses' }])
    assert.throws(() => registry.save(patch, id), { code: 'GLOBAL_MODEL_REPLACEMENT_KEY_REQUIRED' });
  registry.save({ ...moved, apiKey: nextKey, clearInputPrice: true, clearCostBudget: true }, id);
  assert.equal(registry.select(id)?.apiKey, nextKey);
  assert.equal(registry.select(id)?.inputPricePerMillion, undefined);
  registry.save({ apiKey: '   ' }, id);
  assert.equal(registry.select(id)?.apiKey, nextKey);
  assert.equal(registry.save({ clearKey: true }, id).hasKey, false);
  assert.equal(registry.select(id), undefined);
});

test('failed atomic rename retains old metadata, key and admission; corrupted ciphertext fails closed', (t) => {
  const { file, registryDir, registry } = fixture(t);
  const { id } = registry.save({ ...input, apiKey: key });
  const before = fs.readFileSync(file);
  const admitted = registry.select(id)!;
  const rename = t.mock.method(fs, 'renameSync', () => { throw new Error('fixture rename failure'); });
  assert.throws(() => registry.save({ name: 'New name', apiKey: nextKey }, id), unavailable);
  assert.throws(() => registry.delete(id), unavailable);
  rename.mock.restore();
  assert.deepEqual(fs.readFileSync(file), before);
  assert.equal(registry.list()[0]?.name, input.name);
  assert.equal(registry.select(id)?.apiKey, key);
  assert.equal(fs.readdirSync(registryDir).some((name) => name.endsWith('.tmp')), false);
  admitted.assertCurrent();
  fs.writeFileSync(file, '{}');
  assert.throws(() => registry.list(), unavailable);
  assert.throws(() => registry.save(input), unavailable);
  assert.throws(admitted.assertCurrent, unavailable);
  assert.equal(fs.readFileSync(file, 'utf8'), '{}');
});

test('capacity does not evict or block updating existing entries', (t) => {
  const { registry } = fixture(t);
  const first = registry.save(input);
  for (let i = 1; i < 64; i++) registry.save(input);
  assert.throws(() => registry.save(input), { code: 'GLOBAL_MODEL_REGISTRY_FULL' });
  assert.equal(registry.list().length, 64);
  registry.save({ apiKey: key }, first.id);
  assert.equal(registry.select(first.id)?.apiKey, key);
  registry.delete(first.id);
  assert.ok(registry.save(input).id);
});

test('full backup and restore inventory includes global encrypted store', async (t) => {
  const { base, dataDir, registry } = fixture(t);
  const profile = registry.save({ ...input, apiKey: key });
  const destination = path.join(base, 'backup');
  await backupFull({ dataDir, destination, runtimeStopped: true });
  const manifest = validateBackup(destination).manifest;
  assert.ok(manifest.entries.some((entry) => entry.path === 'global-models/model-secrets.enc'));
  if (!process.env.MODEL_SECRETS_KEY)
    assert.ok(manifest.entries.some((entry) => entry.path === 'global-models/model-secrets.key'));
  const target = path.join(base, 'restored');
  await restoreFull({ dataDir: target, backupDir: destination, runtimeStopped: true });
  const restored = createGlobalModelRegistry(target);
  assert.deepEqual(restored.list(), [profile]);
  assert.equal(restored.select(profile.id)?.apiKey, key);
});
