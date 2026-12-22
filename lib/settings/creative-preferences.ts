import { z } from "zod";
import { defaultProjectSettings, projectCreationSettings } from "@/lib/projects/creation";

export const modelCapabilities = {
  analysisModel: "text", characterModel: "image", locationModel: "image",
  storyboardModel: "image", editModel: "image", videoModel: "video",
  audioModel: "audio", lipSyncModel: "lipsync",
} as const;
export type ModelField = keyof typeof modelCapabilities;
export const modelFields = Object.keys(modelCapabilities) as ModelField[];

const route = z.string().trim().min(1).max(1024).nullable();
export const preferencePatch = projectCreationSettings.extend({
  analysisModel: route, characterModel: route, locationModel: route, storyboardModel: route,
  editModel: route, videoModel: route, audioModel: route, lipSyncModel: route,
  visualEra: z.enum(["source", "premodern", "contemporary", "custom"]),
  visualEraCustom: z.string().trim().max(2000).nullable(),
  ttsRate: z.enum(["+0%", "+20%", "+50%", "+100%"]),
}).partial().strict();

export type Preferences = Required<z.infer<typeof preferencePatch>>;
export const systemPreferences: Preferences = {
  ...defaultProjectSettings, visualEra: "source", visualEraCustom: null, ttsRate: "+50%",
  analysisModel: null, characterModel: null, locationModel: null, storyboardModel: null,
  editModel: null, videoModel: null, audioModel: null, lipSyncModel: null,
};
export const preferenceFields = Object.keys(systemPreferences) as (keyof Preferences)[];

export function preferenceChanges(original: Preferences, draft: Preferences) {
  return Object.fromEntries(preferenceFields.filter(key => original[key] !== draft[key]).map(key => [key, draft[key]])) as Partial<Preferences>;
}

type Option = { id: string; modelId?: string; channelId?: string; type?: string; capabilities?: { modalities?: readonly string[] } };

export function supportsPreference(model: Option, field: ModelField) {
  const capability = modelCapabilities[field];
  if (capability === "text") return model.type === "llm" || model.type === "text";
  return model.type === capability || !!model.capabilities?.modalities?.includes(capability);
}
