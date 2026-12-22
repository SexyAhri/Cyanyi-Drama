import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";

import { prisma } from "@/lib/server/prisma";
import { accessibleChannelWhere } from "@/lib/server/channel-access";
import { projectModelKey, resolveProjectModel } from "@/lib/model-catalog/choices";
import { defaultProjectSettings } from "@/lib/projects/creation";
import {
  modelFields, preferencePatch, supportsPreference, systemPreferences,
  type Preferences,
} from "./creative-preferences";

// Separate from the user / project / episode / panel keys used for published Agent and sound policies.
const scopeKey = "project-defaults";

export async function loadCreativePreferences(userId: string, db: Prisma.TransactionClient = prisma): Promise<Preferences> {
  const [row, runtime] = await Promise.all([
    db.productionConfiguration.findUnique({
      where: { userId_scopeKey: { userId, scopeKey } }, select: { published: true },
    }),
    db.userRuntimeSettings.findUnique({
      where: { userId }, select: { videoGenerationRatio: true, videoGenerationResolution: true },
    }),
  ]);
  return {
    ...systemPreferences, ...preferencePatch.parse(row?.published ?? {}),
    ...preferencePatch.parse({
      videoRatio: runtime?.videoGenerationRatio ?? defaultProjectSettings.videoRatio,
      videoResolution: runtime?.videoGenerationResolution ?? defaultProjectSettings.videoResolution,
    }),
  };
}

export class PreferenceError extends Error {}

export async function validatePreferenceModels(userId: string, patch: Partial<Preferences>) {
  const keys = modelFields.filter(key => patch[key]);
  if (!keys.length) return patch;
  const models = await prisma.providerModel.findMany({
    where: { selected: true, channel: { is: accessibleChannelWhere(userId) },
      OR: [{ catalogModelId: null }, { catalogModel: { enabled: true } }] },
    select: { id: true, channelId: true, modelId: true, modelType: true, capabilitiesJson: true },
  });
  const options = models.map(({ modelType, capabilitiesJson, ...model }) => {
    let modalities: unknown;
    try { modalities = JSON.parse(capabilitiesJson)?.modalities; } catch { modalities = []; }
    return { ...model, type: modelType, capabilities: { modalities: Array.isArray(modalities) ? modalities : [] } };
  });
  const result = { ...patch };
  for (const key of keys) {
    const model = resolveProjectModel(options, patch[key]);
    if (!model || !supportsPreference(model, key))
      throw new PreferenceError("所选模型已不可用或不支持该用途，请重新选择。");
    result[key] = projectModelKey(model);
  }
  return result;
}

export async function saveCreativePreferences(userId: string, patch: Partial<Preferences>) {
  const { videoRatio, videoResolution, ...rest } = await validatePreferenceModels(userId, patch);
  return prisma.$transaction(async db => {
    if (videoRatio || videoResolution) {
      const update = { videoGenerationRatio: videoRatio, videoGenerationResolution: videoResolution };
      await db.userRuntimeSettings.upsert({
        where: { userId }, update,
        create: { id: randomUUID(), userId,
          videoGenerationRatio: videoRatio ?? defaultProjectSettings.videoRatio,
          videoGenerationResolution: videoResolution ?? defaultProjectSettings.videoResolution },
      });
    }
    if (Object.keys(rest).length) {
      const where = { userId_scopeKey: { userId, scopeKey } };
      const row = await db.productionConfiguration.upsert({ where, create: { userId, scopeKey }, update: { revision: { increment: 1 } } });
      const published = { ...preferencePatch.parse(row.published ?? {}), ...rest };
      await db.productionConfiguration.update({ where, data: { published, publishedAt: new Date(), version: { increment: 1 } } });
    }
    return loadCreativePreferences(userId, db);
  });
}
