import test from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { runtimeFields, assertRuntimeConfiguration } from './model-runtime-schema.js';
import { modelSettingsService } from './model-settings.js';
function routes(suppliedProvider?: any) {
  const handlers = new Map<string, Function>();
  const models = new Map<string, any>([
    ['one', { id: 'one', name: 'one', baseUrl: 'https://example.com', model: 'a', protocol: 'chat-completions', apiKey: 'secret', hasKey: true, mode: 'live', temperature: 0.1 }],
    ['two', { id: 'two', name: 'two', baseUrl: 'https://example.com', model: 'b', protocol: 'chat-completions', apiKey: '', hasKey: false, mode: 'live' }],
  ]);
  const settings: any = { ...models.get('one'), activeModelId: 'one' };
  const provider = suppliedProvider ?? { models, settings, modelSecrets: new Map([['one', 'secret']]), saveModels() {}, publicSettings: () => ({ ...settings, apiKey: undefined, models: [...models.values()].map(({ apiKey, ...v }) => v) }) };
  if (!suppliedProvider) provider.mutateModels = (mutation: () => void) => { mutation(); provider.saveModels(); };
  const app = Object.fromEntries(['get', 'put', 'post', 'patch', 'delete'].map(method => [method, (path: string, handler: Function) => handlers.set(`${method} ${path}`, handler)]));
  modelSettingsService.register(app as any, { modelProvider: provider } as any);
  const call = (route: string, body: unknown, modelId = 'one') => {
    let result: any;
    const res = { json(v: unknown) { result = v; return res; }, status() { return res; } };
    handlers.get(route)!({ body, params: { modelId } }, res);
    return result;
  };
  return { call, provider };
}
test('runtime API schema rejects coercion and jointly validates partial changes', () => {
  const schema = z.object(runtimeFields);
  assert.throws(() => schema.parse({ maxOutputTokens: '20' }));
  assert.throws(() => schema.parse({ timeoutMs: 1 }));
  assert.throws(() => assertRuntimeConfiguration({ maxOutputTokens: 100, contextWindow: 50 }));
  assert.throws(() => assertRuntimeConfiguration({ protocol: 'anthropic-messages', temperature: 1.5 }));
});
test('model route updates validate before mutation, preserve keys and clear old options on switch', () => {
  const { call, provider } = routes();
  assert.throws(() => call('patch /api/models/:modelId', { temperature: 3 }));
  assert.equal(provider.models.get('one').temperature, 0.1);
  call('patch /api/models/:modelId', { temperature: 0, maxOutputTokens: 32 });
  assert.equal(provider.models.get('one').temperature, 0);
  assert.equal(provider.models.get('one').apiKey, 'secret');
  call('patch /api/models/:modelId', { inputPricePerMillion: 2, outputPricePerMillion: 0 });
  call('patch /api/models/:modelId', { clearInputPrice: true });
  assert.equal(provider.settings.inputPricePerMillion, undefined);
  assert.equal(provider.settings.outputPricePerMillion, 0);
  call('post /api/models/:modelId/select', {}, 'two');
  assert.equal(provider.settings.temperature, undefined);
  assert.equal(provider.settings.maxOutputTokens, undefined);
});
test('budget edits validate merged prices and can clear budget with prices atomically', () => {
  const { call, provider } = routes();
  assert.throws(() => call('patch /api/models/:modelId', { maxEstimatedCostPerCall: 0 }));
  call('patch /api/models/:modelId', { inputPricePerMillion: 0, outputPricePerMillion: 0, maxEstimatedCostPerCall: 0, perCallBudgetTokens: 10000 });
  assert.equal(provider.settings.maxEstimatedCostPerCall, 0);
  assert.throws(() => call('patch /api/models/:modelId', { clearInputPrice: true }));
  assert.equal(provider.settings.inputPricePerMillion, 0);
  call('patch /api/models/:modelId', { clearCostBudget: true, clearTokenBudget: true, clearInputPrice: true });
  assert.equal(provider.settings.maxEstimatedCostPerCall, undefined);
  assert.equal(provider.settings.perCallBudgetTokens, undefined);
  assert.equal(provider.settings.inputPricePerMillion, undefined);
});
test('capability preflight route validates images and never returns secrets', () => {
  const { call } = routes();
  call('patch /api/models/:modelId', { vision: false });
  const denied = call('post /api/models/:modelId/preflight', { imageCount: 1 });
  assert.match(denied.error, /视觉/);
  const allowed = call('post /api/models/:modelId/preflight', { text: 'hello' });
  assert.equal(allowed.ok, true); assert.equal(allowed.estimatedInputTokens, 5);
  assert.ok(!JSON.stringify(allowed).includes('secret'));
});
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createModelProvider } from './model-provider.js';
import { createGlobalModelRegistry } from './global-models.js';
import { bindDocumentStorage } from '../../infrastructure/storage/document-storage.js';

for (const failure of ['secret', 'save'] as const) {
  for (const operation of ['post', 'put', 'patch', 'delete', 'select'] as const) {
    if (failure === 'secret' && operation === 'select') continue;
    test(`failed ${failure} ${operation} restores committed memory and closes model admission`, () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'model-failure-'));
      let failSave = false;
      const disk = new Map<string, string>();
      const unbind = bindDocumentStorage(dir, {
        read: key => disk.get(key) ?? null,
        write(key, value) { if (failSave && key === 'models.json') throw new Error('injected write failure'); disk.set(key, value); },
      });
      try {
        const provider = createModelProvider(dir, false);
        const { call } = routes(provider);
        const body = { name: 'new', baseUrl: 'https://example.com/v1', model: 'new', apiKey: 'new-secret', mode: 'live' };
        call('post /api/models', body);
        const id = [...provider.models.keys()].find(id => id !== 'default')!;
        provider.models.get('default')!.createdAt = '2026-01-01T00:00:00.000Z';
        const before = JSON.stringify(provider.publicSettings());
        const beforeSettings = { ...provider.settings };
        const beforeProfile = provider.models.get(id)!;
        if (failure === 'save') failSave = true;
        else {
          provider.modelSecrets.set = () => { throw new Error('injected secret failure'); };
          provider.modelSecrets.delete = () => { throw new Error('injected secret failure'); };
        }
        const route = operation === 'put' ? 'put /api/settings' : operation === 'post' ? 'post /api/models' : operation === 'select' ? 'post /api/models/:modelId/select' : operation + ' /api/models/:modelId';
        assert.throws(() => call(route, { ...body, model: 'changed', baseUrl: 'https://example.org/v2', apiKey: 'changed-secret', activeModelId: id }, id));
        assert.throws(() => createModelProvider(dir, false), /MODEL_SETTINGS_UNAVAILABLE/);
        assert.equal(JSON.stringify(provider.publicSettings()), before);
        assert.equal(provider.models.get(id), beforeProfile);
        assert.equal(provider.settings.baseUrl, beforeSettings.baseUrl);
        assert.equal(provider.settings.apiKey, beforeSettings.apiKey);
        assert.throws(() => (provider as any).assertAvailable(), /MODEL_SETTINGS_UNAVAILABLE/);
        assert.throws(() => call('post /api/models/:modelId/select', {}, id), /MODEL_SETTINGS_UNAVAILABLE/);
      } finally { unbind(); fs.rmSync(dir, { recursive: true, force: true }); }
    });
  }
}

import { settingsForStep } from '../generation/generation.js';
import { generateModelTransport } from '../generation/model-transport.js';
import type { Step } from '../../../../../shared/types.js';

test('invalid edits do not poison; successful commits restart without exposing admission internals', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'model-success-'));
  try {
    const provider = createModelProvider(dir, false);
    const { call } = routes(provider);
    assert.throws(() => call('patch /api/models/:modelId', { temperature: 3 }, 'default'));
    provider.assertAvailable();
    call('put /api/settings', { baseUrl: 'https://example.com', model: 'saved', mode: 'live', apiKey: 'fake-key' });
    const restarted = createModelProvider(dir, false);
    assert.equal(restarted.settings.model, 'saved');
    assert.equal(restarted.settings.apiKey, 'fake-key');
    assert.ok(!JSON.stringify(restarted.publicSettings()).includes('modelAdmission'));
    assert.ok(!fs.readFileSync(path.join(dir, 'models.json'), 'utf8').includes('modelAdmission'));
    fs.writeFileSync(path.join(dir, 'model-settings-commit.json'), '{broken');
    assert.throws(() => createModelProvider(dir, false), /MODEL_SETTINGS_UNAVAILABLE/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

for (const phase of ['before', 'dns', 'telemetry'] as const) {
  test('shared snapshot latch denies transport at ' + phase + ' without fetch', async () => {
    const modelAdmission = { poisoned: false };
    const settings = { baseUrl: 'https://example.com', model: 'fake', apiKey: 'fake', hasKey: true, mode: 'live' as const, modelAdmission };
    const snapshot = { ...settings };
    const step: Step = { id: 'plan', kind: 'plan', title: 'plan', subtitle: '', prompt: '', status: 'idle', output: '', position: { x: 0, y: 0 } };
    const selected = settingsForStep(step, snapshot);
    assert.equal(selected.modelAdmission, modelAdmission);
    if (phase === 'before') modelAdmission.poisoned = true;
    let fetched = 0;
    await assert.rejects(generateModelTransport(selected, 'input', [], new AbortController().signal, {
      assertUrl: async () => { if (phase === 'dns') modelAdmission.poisoned = true; },
      onAttemptStart: async () => { if (phase === 'telemetry') modelAdmission.poisoned = true; },
      buildRequest: () => ({ url: 'https://example.com', headers: {}, body: {} }),
      parseResponse: () => 'unused',
      fetch: async () => { fetched++; throw new Error('must not fetch'); },
    }), { code: 'MODEL_SETTINGS_UNAVAILABLE', retryable: false });
    assert.equal(fetched, 0);
    assert.throws(() => settingsForStep(step, snapshot), { code: 'MODEL_SETTINGS_UNAVAILABLE' });
  });
}

test('global selection persists only its reference; stale in-flight settings cannot start a new fetch', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'global-model-selection-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dir = path.join(root, 'owner');
  fs.mkdirSync(dir);
  const registry = createGlobalModelRegistry(root);
  const shared = registry.save({ name: 'Shared', baseUrl: 'https://models.example.com/v1', model: 'stub', apiKey: 'shared-test-secret' });
  const { call } = routes(createModelProvider(dir, false, root));
  call('put /api/settings', { baseUrl: 'https://personal.example.com/v1', model: 'personal', mode: 'live', apiKey: 'personal-test-secret', temperature: 0.15 });
  call('post /api/models/:modelId/select', {}, shared.id);
  call('put /api/settings', { mode: 'demo', activeModelId: shared.id });
  const reloaded = createModelProvider(dir, false, root);
  assert.equal(reloaded.publicSettings().mode, 'demo');
  assert.equal(reloaded.publicSettings().activeModelId, shared.id);
  assert.doesNotMatch(fs.readFileSync(path.join(dir, 'models.json'), 'utf8'), /shared-test-secret|models\.example\.com/);
  assert.equal(reloaded.modelSecrets.get(shared.id), undefined);
  routes(reloaded).call('put /api/settings', { mode: 'live', activeModelId: shared.id });
  const selected = reloaded.runtimeSettings([]);
  assert.equal(selected.apiKey, 'shared-test-secret');
  assert.equal(selected.temperature, undefined);
  const step: Step = { id: 'plan', kind: 'plan', title: 'plan', subtitle: '', prompt: '', status: 'idle', output: '', position: { x: 0, y: 0 }, modelId: shared.id };
  assert.equal(settingsForStep(step, selected).apiKey, 'shared-test-secret');
  let fetched = false;
  await assert.rejects(generateModelTransport(selected, 'fixture', [], new AbortController().signal, {
    assertUrl: async () => {},
    onAttemptStart: async () => { registry.delete(shared.id); },
    buildRequest: () => ({ url: 'https://models.example.com/v1/chat/completions', headers: {}, body: {} }),
    parseResponse: () => 'unused',
    fetch: async () => { fetched = true; throw new Error('must not fetch'); },
  }), { code: 'MODEL_UNAVAILABLE', retryable: false });
  assert.equal(fetched, false);
  assert.throws(() => reloaded.runtimeSettings([]), { code: 'MODEL_UNAVAILABLE' });
});
