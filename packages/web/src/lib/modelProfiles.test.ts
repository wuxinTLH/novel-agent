import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { hasPermission, ROLE_IDS } from '../../../../shared/permissions';
import type { ModelProfile, ModelSettings } from '../../../../shared/types';
import { defaultAnalysisModelId, isGlobalModel, resolveActiveModel } from './modelProfiles';

const account: ModelProfile = { id: 'private', name: 'Private', baseUrl: 'https://example.invalid', model: 'fixture', protocol: 'chat-completions', enabled: true, hasKey: true, createdAt: '2024-01-01' };
const global: ModelProfile = { ...account, id: 'global-test', scope: 'global' };
const settings: ModelSettings = { ...account, mode: 'live', models: [account, global] };

test('either global marker prevents treating a shared row as editable account data', () => {
  assert.equal(isGlobalModel(account), false);
  assert.equal(isGlobalModel(global), true);
  assert.equal(isGlobalModel({ id: global.id }), true);
  assert.equal(isGlobalModel({ id: account.id, scope: 'global' }), true);
});

test('chapter analysis defaults to the exact selected eligible global model', () => {
  const selected = { ...settings, activeModelId: global.id };
  assert.equal(resolveActiveModel(selected), global);
  assert.equal(defaultAnalysisModelId(selected), global.id);
});

test('unavailable selected models never fall back to an account key', () => {
  const selected = { ...settings, activeModelId: global.id, models: [account] };
  assert.equal(resolveActiveModel(selected), undefined);
  assert.equal(defaultAnalysisModelId(selected), '');
  assert.equal(defaultAnalysisModelId({ ...selected, models: [account, { ...global, enabled: false }] }), '');
  assert.equal(defaultAnalysisModelId({ ...selected, models: [account, { ...global, hasKey: false }] }), '');
  assert.equal(defaultAnalysisModelId(settings), account.id);
});

test('global key tab and its panel are guarded by an explicit permission', () => {
  const source = readFileSync(new URL('../components/administration/Administration.tsx', import.meta.url), 'utf8');
  assert.deepEqual(ROLE_IDS.filter((role) => hasPermission(role, 'models.global.manage')), ['superadmin', 'admin']);
  assert.ok(source.includes("globalModels: 'models.global.manage'"));
  assert.ok(source.includes("allowed('models.global.manage') && <section"));
});
