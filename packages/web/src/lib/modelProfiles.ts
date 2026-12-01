import type { ModelProfile, ModelSettings } from '../../../../shared/types';

// Either marker is sufficient to keep a reserved model out of account mutations.
export function isGlobalModel(model: Pick<ModelProfile, 'id' | 'scope'>): boolean {
  return model.scope === 'global' || model.id.startsWith('global-');
}

export function isLiveModel(model: ModelProfile): boolean {
  return model.enabled && model.hasKey;
}

export function resolveActiveModel(settings: ModelSettings): ModelProfile | undefined {
  return settings.activeModelId ? settings.models?.find(({ id }) => id === settings.activeModelId) : undefined;
}

export function defaultAnalysisModelId(settings: ModelSettings): string {
  if (settings.activeModelId) {
    const model = resolveActiveModel(settings);
    return model && isLiveModel(model) ? model.id : '';
  }
  return settings.models?.find(isLiveModel)?.id ?? '';
}
