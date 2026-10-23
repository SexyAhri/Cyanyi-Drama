/** Group only explicit catalog bindings; names and inferred capabilities never merge models. */
export function groupCatalogChoices<T extends { id: string; catalogModelId?: string | null; type?: string; catalogModel?: { enabled?: boolean } | null }>(models: T[], selectedId?: string): T[] {
  const groups = new Map<string, T>();
  for (const model of models) {
    if (model.catalogModel?.enabled === false && model.id !== selectedId) continue;
    const key = model.catalogModelId ? JSON.stringify([model.catalogModelId, model.type]) : model.id;
    if (!groups.has(key) || model.id === selectedId) groups.set(key, model);
  }
  return [...groups.values()];
}
