import { resolveProjectModel } from "@/lib/model-catalog/choices";
import type { ProjectConfig } from "@/lib/projects/types";
import { generateStudioAssetBatch } from "../api";
import type { StudioMediaTask, StudioModelOption } from "../types";
import { assetImageState, isAssetTaskActive, latestEntityTask, type StudioAssetEntity, type StudioAssetKind } from "./asset-view-model";

export type AssetModels = Pick<ProjectConfig, "characterModel" | "locationModel">;
export type AssetModelChoices = Partial<Record<StudioAssetKind, string>>;
export type FillGroup = {
  model?: StudioModelOption;
  kinds: StudioAssetKind[];
  targets: StudioAssetEntity[];
};

export function assetModelPreference(kind: StudioAssetKind, config: AssetModels) {
  if (kind === "character") return config.characterModel;
  if (kind === "location") return config.locationModel;
  return null;
}

export function missingAssetGroups(
  entities: StudioAssetEntity[], tasks: StudioMediaTask[], models: StudioModelOption[],
  config: AssetModels, choices: AssetModelChoices,
) {
  const seen = new Set<string>();
  const groups = new Map<string, FillGroup>();
  for (const entity of entities) {
    const key = entity.kind + ":" + entity.id;
    if (seen.has(key) || assetImageState(entity).preview || isAssetTaskActive(latestEntityTask(entity, tasks))) continue;
    seen.add(key);
    const preference = assetModelPreference(entity.kind, config);
    const preferred = resolveProjectModel(models, preference);
    const choice = choices[entity.kind];
    const model = choice ? resolveProjectModel(models, choice) : preferred;
    // Changing one configured group to the other's model must not merge their controls.
    const groupKey = JSON.stringify([preferred?.id ?? preference, model?.id ?? choice]);
    const group: FillGroup = groups.get(groupKey) ?? { model, kinds: [], targets: [] };
    if (!group.kinds.includes(entity.kind)) group.kinds.push(entity.kind);
    group.targets.push(entity);
    groups.set(groupKey, group);
  }
  return [...groups.values()];
}

export function readyToFill(group: FillGroup) {
  const model = group.model;
  return !!model && model.catalogModel?.enabled !== false &&
    (!model.priceHints || !!model.priceHints.image?.length) &&
    group.targets.every(target => target.generationPrompt.trim());
}

export async function submitMissingAssets(projectId: string, groups: FillGroup[], fallback: string) {
  let submitted = 0;
  let skipped = 0;
  const failed = new Map<string, string>();
  const accepted = new Map<string, string>();
  for (const { model, targets } of groups) {
    if (!model) continue;
    for (let start = 0; start < targets.length; start += 50) {
      const items = targets.slice(start, start + 50).map(target => ({
        targetType: target.kind, targetId: target.id, prompt: target.generationPrompt.trim(),
      }));
      try {
        const result = await generateStudioAssetBatch(projectId, {
          channelId: model.channelId, model: model.modelId, missingOnly: true, items, prompt: items[0].prompt,
        });
        submitted += result.count;
        skipped += result.skipped?.length ?? 0;
        for (const { item, task } of result.results) accepted.set(item.targetId, task.id);
        for (const failure of result.failures ?? []) failed.set(failure.item.targetId, failure.message);
      } catch (error) {
        for (const item of items) failed.set(item.targetId, error instanceof Error ? error.message : fallback);
      }
    }
  }
  return { submitted, skipped, failed, accepted };
}
