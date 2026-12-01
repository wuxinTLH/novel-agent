import { createGlobalModelRegistry, isGlobalModelId } from './global-models.js';
import { GenerationError } from '../generation/generation.js';
import { runtimeValues } from './model-runtime-schema.js';
import path from 'node:path';
import { type ModelProfile } from '../../../../../shared/types.js';
import { normalizeProtocol, type RuntimeSettings } from '../generation/engine.js';
import { ModelSecretStore } from '../../infrastructure/security/secrets.js';
import { readDocumentFile, writeDocumentFile } from '../../infrastructure/storage/document-storage.js';
export function createModelProvider(dir: string, inheritEnvironment = true, globalModelsRoot?: string) {
  const globals = globalModelsRoot === undefined ? undefined : createGlobalModelRegistry(globalModelsRoot);
  const commitFile = path.join(dir, 'model-settings-commit.json');
  const commitSource = readDocumentFile(commitFile);
  if (commitSource !== null) {
    let commit: unknown;
    try { commit = JSON.parse(commitSource); } catch { throw new Error('MODEL_SETTINGS_UNAVAILABLE'); }
    if (!commit || typeof commit !== 'object' || Array.isArray(commit) ||
        Object.keys(commit).length !== 2 || (commit as { version?: unknown }).version !== 1 ||
        (commit as { pending?: unknown }).pending !== false) throw new Error('MODEL_SETTINGS_UNAVAILABLE');
  }
  const modelAdmission = { poisoned: false };
  const assertAvailable = () => {
    if (modelAdmission.poisoned) throw Object.assign(new Error('MODEL_SETTINGS_UNAVAILABLE：模型配置提交失败，请停服核对持久化配置后重启。'), { code: 'MODEL_SETTINGS_UNAVAILABLE', status: 503, retryable: false });
  };
  const env = inheritEnvironment ? process.env : {};
  const models = new Map<string, RuntimeSettings>();
  const modelSecrets = new ModelSecretStore(dir);
  const defaultModelId = 'default';
  const modelsFile = path.join(dir, 'models.json');
  const savedModelState = (() => {
    const source = readDocumentFile(modelsFile);
    if (source === null) return { models: [] as RuntimeSettings[], activeModelId: '', globalMode: undefined };
    try {
      const parsed = JSON.parse(source) as
        RuntimeSettings[] | { models?: RuntimeSettings[]; activeModelId?: string; globalMode?: unknown };
      if (Array.isArray(parsed)) return { models: parsed, activeModelId: '', globalMode: undefined };
      return {
        models: Array.isArray(parsed.models) ? parsed.models : [],
        activeModelId: typeof parsed.activeModelId === 'string' ? parsed.activeModelId : '',
        globalMode: parsed.globalMode === 'demo' ? 'demo' as const : 'live' as const,
      };
    } catch {
      return { models: [] as RuntimeSettings[], activeModelId: '', globalMode: undefined };
    }
  })();
  const savedModels = savedModelState.models;
  const savedDefault = savedModels.find((model) => (model.id || defaultModelId) === defaultModelId);
  const settings: RuntimeSettings = {
    baseUrl: savedDefault?.baseUrl || env.MODEL_BASE_URL || 'https://api.openai.com/v1',
    model: savedDefault?.model || env.MODEL_NAME || 'gpt-4.1-mini',
    modelAdmission,
    apiKey: '',
    hasKey: false,
    mode: savedDefault?.mode || (env.MODEL_API_KEY ? 'live' : 'demo'),
    activeModelId: savedModelState.activeModelId || savedDefault?.id || defaultModelId,
    protocol: normalizeProtocol(savedDefault?.protocol || env.MODEL_PROTOCOL),
  };
  if (!savedModels.length) models.set(defaultModelId, { ...settings, id: defaultModelId, name: '默认模型' });
  for (const model of savedModels) {
    const id = model.id || defaultModelId;
    if (isGlobalModelId(id)) continue;
    const restoredKey = modelSecrets.get(id) || (id === defaultModelId ? env.MODEL_API_KEY || '' : '');
    models.set(id, {
      ...model,
      modelAdmission,
      id,
      protocol: normalizeProtocol(model.protocol),
      apiKey: restoredKey,
      hasKey: !!restoredKey,
      mode: model.mode || settings.mode,
    });
  }
  {
    const active = models.get(settings.activeModelId || '') || models.values().next().value;
    if (isGlobalModelId(settings.activeModelId || '')) {
      settings.mode = savedModelState.globalMode ?? 'live';
    } else if (active)
      Object.assign(settings, active, {
        apiKey: active.apiKey,
        hasKey: !!active.apiKey,
        activeModelId: active.id,
      });
  }
  const saveModels = () => {
    const safe = {
      activeModelId: settings.activeModelId,
      ...(isGlobalModelId(settings.activeModelId || '') ? { globalMode: settings.mode } : {}),
      models: Array.from(models.values()).map(({ apiKey: _apiKey, modelAdmission: _admission, ...model }) => model),
    };
    writeDocumentFile(modelsFile, JSON.stringify(safe, null, 2));
  };
  // Synchronous transaction for memory only. Secret and document writes are NOT atomic.
  // Never compensate/replay an uncertain disk/SQL write; keep this provider poisoned.
  const mutateModels = (mutation: () => void) => {
    assertAvailable();
    const previousModels = [...models].map(([id, model]) => ({ id, model, value: { ...model } }));
    const previousSettings = { ...settings };
    const restore = (target: RuntimeSettings, value: RuntimeSettings) => {
      for (const key of Object.keys(target)) delete (target as unknown as Record<string, unknown>)[key];
      Object.assign(target, value);
    };
    try {
      // Durable intent precedes either non-atomic write; pending/invalid blocks restart.
      writeDocumentFile(commitFile, JSON.stringify({ version: 1, pending: true }));
      mutation();
      for (const model of models.values()) model.modelAdmission = modelAdmission;
      saveModels();
      writeDocumentFile(commitFile, JSON.stringify({ version: 1, pending: false }));
    } catch {
      models.clear();
      for (const previous of previousModels) {
        restore(previous.model, previous.value);
        models.set(previous.id, previous.model);
      }
      restore(settings, previousSettings);
      modelAdmission.poisoned = true;
      assertAvailable();
    }
  };
  const publicModel = (m: RuntimeSettings): ModelProfile => ({
    id: m.id || defaultModelId,
    name: m.name || '未命名模型',
    baseUrl: m.baseUrl,
    model: m.model,
    protocol: normalizeProtocol(m.protocol),
    hasKey: !!m.apiKey,
    enabled: m.enabled !== false,
    createdAt: m.createdAt || new Date().toISOString(),
    ...runtimeValues(m),
  });
  const profileFor = (id: string) => isGlobalModelId(id) ? globals?.select(id) : models.get(id);
  const publishedModels = () => globals?.list().filter((model) => model.enabled && model.hasKey) ?? [];
  const publicSettings = () => {
    const shared = publishedModels();
    const globalSelected = isGlobalModelId(settings.activeModelId || '');
    const active = globalSelected ? shared.find((model) => model.id === settings.activeModelId) : settings;
    return {
      baseUrl: active?.baseUrl ?? '',
      model: active?.model ?? '',
      mode: settings.mode,
      protocol: normalizeProtocol(active?.protocol),
      hasKey: active?.hasKey ?? false,
      ...(active ? runtimeValues(active) : {}),
      activeModelId: settings.activeModelId || defaultModelId,
      models: [...Array.from(models.values()).map(publicModel), ...shared],
    };
  };
  const runtimeSettings = (modelIds: readonly string[]) => {
    assertAvailable();
    const id = settings.activeModelId || '';
    const selectedGlobal = isGlobalModelId(id);
    const requested = new Set(modelIds.filter(isGlobalModelId));
    if (selectedGlobal) requested.add(id);
    const shared = requested.size ? globals?.available().filter((profile) => requested.has(profile.id!)) ?? [] : [];
    const active = selectedGlobal ? shared.find((profile) => profile.id === id) : models.get(id);
    if (selectedGlobal && !active) throw new GenerationError('全局模型已停用或删除，请重新选择模型。', 409, 'MODEL_UNAVAILABLE');
    return {
      ...(selectedGlobal ? { modelAdmission } : settings), ...active!,
      activeModelId: settings.activeModelId,
      apiKey: active?.apiKey ?? '',
      hasKey: !!active?.apiKey,
      mode: settings.mode,
      modelProfiles: [...models.values(), ...shared],
    };
  };
  return { models, settings, modelSecrets, saveModels, publicSettings, mutateModels, assertAvailable, profileFor, runtimeSettings };
}
export type ModelProvider = ReturnType<typeof createModelProvider>;
