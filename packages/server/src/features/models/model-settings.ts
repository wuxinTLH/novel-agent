import { isGlobalModelId } from './global-models.js';
import { GenerationError } from '../generation/generation.js';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { modelProtocols } from '../../../../../shared/types.js';
import { assertPublicModelUrl, type RuntimeSettings } from '../generation/engine.js';
import type { FeatureService } from '../../core/context.js';
import { runtimeFields, runtimeValues, assertRuntimeConfiguration, clearRuntimePrices } from './model-runtime-schema.js';
import { preflightModel, modelRuntimeNumericRules } from '../../../../../shared/model-runtime.js';
function activateModel(settings: RuntimeSettings, model: RuntimeSettings) {
  for (const key of [...Object.keys(modelRuntimeNumericRules), 'vision']) delete (settings as unknown as Record<string, unknown>)[key];
  Object.assign(settings, model, { activeModelId: model.id });
}
const protocolSchema = z.enum(modelProtocols);
export const modelSettingsService: FeatureService = {
  id: 'model-settings',
  register(app, context) {
    const { modelProvider } = context;
    const { models, settings, modelSecrets, mutateModels, publicSettings } = modelProvider;
    app.get('/api/settings', (_req, res) => res.json(publicSettings()));
    const readonlyGlobal = () => new GenerationError('全局模型只能由管理员修改。', 403, 'GLOBAL_MODEL_READ_ONLY');
    app.put('/api/settings', (req, res) => {
      const currentId = settings.activeModelId;
      const modeOnly = z.strictObject({ mode: z.enum(['demo', 'live']), activeModelId: z.string() }).safeParse(req.body);
      if (modeOnly.success) {
        const { mode, activeModelId } = modeOnly.data;
        if (currentId !== activeModelId || !modelProvider.profileFor(activeModelId))
          throw new GenerationError('当前模型已变更或不可用，请重新选择。', 409, 'MODEL_UNAVAILABLE');
        mutateModels(() => {
          settings.mode = mode;
          const personal = models.get(activeModelId);
          if (personal) personal.mode = mode;
        });
        return res.json(publicSettings());
      }
      if (isGlobalModelId(currentId || '') || (typeof req.body?.activeModelId === 'string' && isGlobalModelId(req.body.activeModelId))) throw readonlyGlobal();
      const v = z
        .object({
          ...runtimeFields,
          baseUrl: z
            .url()
            .refine((value) => /^https?:\/\//.test(value))
            .refine((value) => {
              assertPublicModelUrl(value);
              return true;
            }),
          model: z.string().trim().min(1).max(100),
          mode: z.enum(['demo', 'live']),
          protocol: protocolSchema.optional(),
          apiKey: z.string().max(1000).optional(),
          clearKey: z.boolean().optional(),
          activeModelId: z.string().optional(),
        })
        .parse(req.body);
      const targetId =
        v.activeModelId && models.has(v.activeModelId) ? v.activeModelId : settings.activeModelId;
      const target = targetId ? models.get(targetId) : undefined;
      if (!target) return res.status(404).json({ error: '当前模型不存在，请先添加模型。' });
      assertRuntimeConfiguration({ ...target, ...v });
      mutateModels(() => {
        Object.assign(target, runtimeValues(v));
        clearRuntimePrices(target, v);
        settings.activeModelId = target.id;
        target.baseUrl = v.baseUrl.replace(/\/$/, '');
        target.model = v.model;
        target.mode = v.mode;
        if (v.protocol) target.protocol = v.protocol;
        if (v.clearKey) {
          target.apiKey = '';
          modelSecrets.delete(target.id!);
        } else if (v.apiKey) {
          target.apiKey = v.apiKey;
          modelSecrets.set(target.id!, v.apiKey);
        }
        target.hasKey = !!target.apiKey;
        activateModel(settings, target);
      });
      res.json(publicSettings());
    });
    app.get('/api/models', (_req, res) => res.json(publicSettings().models));
    app.post('/api/models/:modelId/preflight', (req, res) => {
      const model = isGlobalModelId(req.params.modelId) ? modelProvider.profileFor(req.params.modelId) : models.get(req.params.modelId);
      if (!model) return res.status(404).json({ error: '模型不存在。' });
      const body = z.object({ text: z.string().max(150_000).default(''), imageCount: z.number().int().min(0).max(100).default(0) }).parse(req.body);
      try {
        const result = preflightModel(model, body.text, body.imageCount);
        return res.json({ ok: true, estimatedInputTokens: result.estimatedInputTokens, estimated: true });
      } catch (error) {
        return res.status(400).json({ error: error instanceof Error ? error.message : '模型能力预检失败。' });
      }
    });
    app.post('/api/models', (req, res) => {
      const v = z
        .object({
          ...runtimeFields,
          name: z.string().trim().min(1).max(100),
          baseUrl: z
            .url()
            .refine((value) => /^https?:\/\//.test(value))
            .refine((value) => {
              assertPublicModelUrl(value);
              return true;
            }),
          model: z.string().trim().min(1).max(100),
          protocol: protocolSchema.default('chat-completions'),
          apiKey: z.string().max(1000).optional(),
          enabled: z.boolean().default(true),
        })
        .parse(req.body);
      assertRuntimeConfiguration(v);
      const id = randomUUID();
      const profile: RuntimeSettings = {
        ...v,
        id,
        createdAt: new Date().toISOString(),
        hasKey: !!v.apiKey,
        mode: 'live',
        apiKey: v.apiKey || '',
      };
      mutateModels(() => {
        models.set(id, profile);
        if (v.apiKey) modelSecrets.set(id, v.apiKey);
      });
      res.status(201).json(publicSettings().models.find((m) => m.id === id));
    });
    app.patch('/api/models/:modelId', (req, res) => {
      if (isGlobalModelId(req.params.modelId)) throw readonlyGlobal();
      const existing = models.get(req.params.modelId);
      if (!existing) return res.status(404).json({ error: '模型不存在。' });
      const v = z
        .object({
          ...runtimeFields,
          name: z.string().trim().min(1).max(100).optional(),
          baseUrl: z.url().refine(value => { assertPublicModelUrl(value); return true; }).optional(),
          model: z.string().trim().min(1).max(100).optional(),
          protocol: protocolSchema.optional(),
          apiKey: z.string().max(1000).optional(),
          clearKey: z.boolean().optional(),
          enabled: z.boolean().optional(),
        })
        .parse(req.body);
      assertRuntimeConfiguration({ ...existing, ...v });
      mutateModels(() => {
        Object.assign(existing, runtimeValues(v));
        clearRuntimePrices(existing, v);
        if (v.name !== undefined) existing.name = v.name;
        if (v.baseUrl !== undefined) existing.baseUrl = v.baseUrl.replace(/\/$/, '');
        if (v.model !== undefined) existing.model = v.model;
        if (v.protocol !== undefined) existing.protocol = v.protocol;
        if (v.enabled !== undefined) existing.enabled = v.enabled;
        if (v.clearKey) {
          existing.apiKey = '';
          modelSecrets.delete(existing.id!);
        } else if (v.apiKey) {
          existing.apiKey = v.apiKey;
          modelSecrets.set(existing.id!, v.apiKey);
        }
        existing.hasKey = !!existing.apiKey;
        if (settings.activeModelId === existing.id) activateModel(settings, existing);
      });
      res.json(publicSettings().models.find((m) => m.id === existing.id));
    });
    app.delete('/api/models/:modelId', (req, res) => {
      if (isGlobalModelId(req.params.modelId)) throw readonlyGlobal();
      if (!models.has(req.params.modelId)) return res.status(404).json({ error: '模型不存在。' });
      mutateModels(() => {
        models.delete(req.params.modelId);
        modelSecrets.delete(req.params.modelId);
        if (settings.activeModelId === req.params.modelId) {
          const next = models.values().next().value;
          if (next) activateModel(settings, next);
          else settings.activeModelId = undefined;
        }
      });
      res.json(publicSettings().models);
    });
    app.post('/api/models/:modelId/select', (req, res) => {
      if (isGlobalModelId(req.params.modelId)) {
        z.strictObject({}).parse(req.body ?? {});
        if (!modelProvider.profileFor(req.params.modelId))
          throw new GenerationError('全局模型已停用或删除，请重新选择模型。', 409, 'MODEL_UNAVAILABLE');
        mutateModels(() => { settings.activeModelId = req.params.modelId; settings.mode = 'live'; });
        return res.json(publicSettings());
      }
      const model = models.get(req.params.modelId);
      if (!model) return res.status(404).json({ error: '模型不存在。' });
      mutateModels(() => {
        activateModel(settings, model);
      });
      res.json(publicSettings());
    });
  },
};
