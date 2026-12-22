/** Group only explicit catalog bindings; names and inferred capabilities never merge models. */
export function groupCatalogChoices<T extends { id: string; catalogModelId?: string | null; type?: string; channelGroup?: { id: string | null }; catalogModel?: { enabled?: boolean } | null }>(models: T[], selectedId?: string): T[] {
  const groups = new Map<string, T>();
  for (const model of models) {
    if (model.catalogModel?.enabled === false && model.id !== selectedId) continue;
    const key = model.catalogModelId ? JSON.stringify([model.catalogModelId, model.type, model.channelGroup?.id ?? null]) : model.id;
    if (!groups.has(key) || model.id === selectedId) groups.set(key, model);
  }
  return [...groups.values()];
}

type ProjectModel = { id: string; channelId?: string; modelId?: string };

/** Studio and the settings dialog can use different row IDs for the same route. */
export function projectModelKey(model: ProjectModel) {
  return model.channelId && model.modelId ? `${model.channelId}::${model.modelId}` : model.id;
}

export function resolveProjectModel<T extends ProjectModel>(models: T[], key?: string | null) {
  if (!key) return models[0];
  // Look up the complete key before legacy row IDs and unqualified upstream names.
  // A removed or restricted route must not switch to another channel on reload.
  return models.find(model => projectModelKey(model) === key)
    ?? models.find(model => model.id === key)
    ?? models.find(model => model.modelId === key);
}

export function projectPromptSettings<T extends object>(settings: T): T {
  return Object.fromEntries(Object.entries(settings).map(([field, value]) => [
    field, field.endsWith("Model") && typeof value === "string" ? value.replace(/^[^:]+::/, "") : value,
  ])) as T;
}
