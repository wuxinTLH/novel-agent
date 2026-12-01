import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { isIP } from 'node:net';
import path from 'node:path';
import { z } from 'zod';
import { modelProtocols, type ModelProfile } from '../../../../../shared/types.js';
import { ModelSecretStore } from '../../infrastructure/security/secrets.js';
import { assertPublicModelUrl, type RuntimeSettings } from '../generation/engine.js';
import { GenerationError } from '../generation/generation.js';
import { assertRuntimeConfiguration, clearRuntimePrices, runtimeFields, runtimeValues } from './model-runtime-schema.js';

const MAX_GLOBAL_MODELS = 64;
// Reserved AAD domain within ModelSecretStore's backup-compatible model:<id> format.
const REGISTRY_ENTRY = '__global_model_registry_v1__';
const globalId = /^global-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export function isGlobalModelId(id: string): boolean {
  return id.length === 43 && globalId.test(id);
}

const baseUrl = z.string().trim().max(2_048).refine((value) => {
  // Check the raw separators too: URL.search/hash are empty for a bare '?' or '#'.
  if (!/^https:\/\/[^/@?#]+(?:\/|$)/i.test(value) || /[\x00-\x20\x7f\\?#]/.test(value)) return false;
  try {
    const url = assertPublicModelUrl(value);
    const host = url.hostname.replace(/\.$/, '');
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) return false;
    // Require public DNS for IPv6 services; do not admit ambiguous/mapped IPv6 literals.
    if (host.startsWith('[')) return false;
    if (isIP(host) === 4) {
      const [a, b, c] = host.split('.').map(Number);
      return !(a === 0 || a === 10 || a === 127 || a >= 224 ||
        (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
        (a === 172 && b >= 16 && b <= 31) || (a === 192 && (b === 168 || (b === 0 && (c === 0 || c === 2)))) ||
        (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
        (a === 203 && b === 0 && c === 113));
    }
    return host.includes('.') && !/\.(?:local|internal|home\.arpa)$/i.test(host);
  } catch {
    return false;
  }
}, '模型地址必须是无账号、查询参数或片段的公网 HTTPS 地址。')
  .transform((value) => new URL(value).href.replace(/\/+$/, ''))
  .pipe(z.string().max(2_048));

const {
  clearInputPrice, clearOutputPrice, clearTokenBudget, clearCostBudget, ...options
} = runtimeFields;
const profileFields = {
  ...options,
  name: z.string().trim().min(1).max(100),
  baseUrl,
  model: z.string().trim().min(1).max(100),
  protocol: z.enum(modelProtocols),
  enabled: z.boolean(),
  // Header-safe credentials only; a blank form value never replaces a saved key.
  apiKey: z.string().trim().max(1_000).regex(/^[\x21-\x7e]*$/),
};
const createSchema = z.strictObject({
  ...profileFields,
  protocol: profileFields.protocol.default('chat-completions'),
  enabled: profileFields.enabled.default(true),
  apiKey: profileFields.apiKey.default(''),
});
const patchSchema = z.strictObject({
  ...profileFields, clearKey: z.boolean(), clearInputPrice, clearOutputPrice, clearTokenBudget, clearCostBudget,
}).partial().refine((value) => !value.clearKey || !value.apiKey, '不能同时清除和替换模型密钥。');
const entrySchema = z.strictObject({
  ...profileFields,
  id: z.string().refine(isGlobalModelId),
  createdAt: z.iso.datetime(),
  revision: z.uuidv4(),
});
const registrySchema = z.strictObject({ version: z.literal(1), models: z.array(entrySchema).max(MAX_GLOBAL_MODELS) })
  .refine(({ models }) => new Set(models.map(({ id }) => id)).size === models.length);
type Entry = z.infer<typeof entrySchema>;

function publicProfile(entry: Entry): ModelProfile & { scope: 'global' } {
  const { id, name, baseUrl, model, protocol, enabled, createdAt, apiKey } = entry;
  return { ...runtimeValues(entry), id, name, baseUrl, model, protocol, enabled, createdAt, hasKey: !!apiKey, scope: 'global' };
}

function unavailable() {
  return new GenerationError('全局模型配置不可用。', 503, 'GLOBAL_MODEL_REGISTRY_UNAVAILABLE');
}
function notFound() {
  return new GenerationError('全局模型不存在。', 404, 'GLOBAL_MODEL_NOT_FOUND');
}

export function createGlobalModelRegistry(root: string) {
  // The main control plane is the only writer (single-instance data lock). Worker reads
  // take fresh snapshots; no mutable registry or environment API key is copied into them.
  const dir = path.resolve(root, 'global-models');
  const file = path.join(dir, 'model-secrets.enc');
  function load() {
    try {
      const stat = fs.lstatSync(dir, { throwIfNoEntry: false });
      if (!stat) return { models: [] as Entry[] };
      if (!stat.isDirectory() || stat.isSymbolicLink()) throw unavailable();
      // Avoid creating a key on the empty path (including after a failed first save).
      if (!fs.lstatSync(file, { throwIfNoEntry: false })) return { models: [] as Entry[] };
      const store = new ModelSecretStore(dir);
      const source = store.get(REGISTRY_ENTRY);
      if (source === undefined) throw unavailable();
      const { models } = registrySchema.parse(JSON.parse(source));
      for (const model of models) assertRuntimeConfiguration(model);
      return { models, store };
    } catch {
      throw unavailable();
    }
  }

  function commit(models: Entry[], store?: ModelSecretStore) {
    try {
      if (!store) {
        const stat = fs.lstatSync(dir, { throwIfNoEntry: false });
        if (!stat) fs.mkdirSync(dir, { mode: 0o700 });
        else if (!stat.isDirectory() || stat.isSymbolicLink()) throw unavailable();
        store = new ModelSecretStore(dir);
      }
      // One atomic rename publishes the encrypted metadata, revisions and credentials together.
      store.set(REGISTRY_ENTRY, JSON.stringify({ version: 1, models }));
    } catch {
      throw unavailable();
    }
  }

  function runtimeProfile(model: Entry): RuntimeSettings & { assertCurrent: () => void } {
    const { id, revision } = model;
    return {
      ...publicProfile(model), mode: 'live', apiKey: model.apiKey,
      assertCurrent() {
        if (!load().models.some((entry) => entry.id === id && entry.revision === revision && entry.enabled && entry.apiKey))
          throw new GenerationError('全局模型配置已更改，请重新选择模型。', 409, 'GLOBAL_MODEL_CHANGED');
      },
    };
  }

  return {
    list(): (ModelProfile & { scope: 'global' })[] {
      return load().models.map(publicProfile);
    },
    save(input: unknown, id?: string): ModelProfile & { scope: 'global' } {
      if (id !== undefined && !isGlobalModelId(id)) throw notFound();
      const { models, store } = load();
      let next: Entry;
      if (id === undefined) {
        const value = createSchema.parse(input);
        assertRuntimeConfiguration(value);
        if (models.length >= MAX_GLOBAL_MODELS)
          throw new GenerationError('全局模型数量已达上限。', 409, 'GLOBAL_MODEL_REGISTRY_FULL');
        next = { ...value, id: 'global-' + randomUUID(), createdAt: new Date().toISOString(), revision: randomUUID() };
        models.push(next);
      } else {
        const index = models.findIndex((entry) => entry.id === id);
        if (index < 0) throw notFound();
        const previous = models[index]!;
        const value = patchSchema.parse(input);
        const { name, baseUrl, model, protocol, enabled, apiKey, clearKey } = value;
        if (previous.apiKey && ((baseUrl !== undefined && baseUrl !== previous.baseUrl) ||
            (protocol !== undefined && protocol !== previous.protocol)) && (!apiKey || apiKey === previous.apiKey))
          throw new GenerationError('更改全局模型地址或协议必须提供新的密钥。', 400, 'GLOBAL_MODEL_REPLACEMENT_KEY_REQUIRED');
        next = {
          ...previous, ...runtimeValues(value),
          name: name ?? previous.name, baseUrl: baseUrl ?? previous.baseUrl, model: model ?? previous.model,
          protocol: protocol ?? previous.protocol, enabled: enabled ?? previous.enabled,
          apiKey: clearKey ? '' : apiKey || previous.apiKey, revision: randomUUID(),
        };
        clearRuntimePrices(next, value);
        assertRuntimeConfiguration(next);
        models[index] = next;
      }
      const profile = publicProfile(next);
      commit(models, store);
      return profile;
    },
    delete(id: string): void {
      if (!isGlobalModelId(id)) throw notFound();
      const { models, store } = load();
      const index = models.findIndex((model) => model.id === id);
      if (index < 0) throw notFound();
      models.splice(index, 1);
      // Preserve an authenticated empty registry after the last deletion.
      commit(models, store);
    },
    select(id: string): (RuntimeSettings & { assertCurrent: () => void }) | undefined {
      if (!isGlobalModelId(id)) return undefined;
      const model = load().models.find((entry) => entry.id === id);
      return model?.enabled && model.apiKey ? runtimeProfile(model) : undefined;
    },
    /** Internal generation snapshot; contains credentials and must never be serialized. */
    available(): (RuntimeSettings & { assertCurrent: () => void })[] {
      return load().models.filter((model) => model.enabled && model.apiKey).map(runtimeProfile);
    },
  };
}
