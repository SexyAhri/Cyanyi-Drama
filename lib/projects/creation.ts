import { z } from "zod";
import { DEFAULT_EPISODE_TARGET_SECONDS, isEpisodeTargetDurationSeconds } from "@/lib/episodes/episode-duration";
import { DEFAULT_RUNTIME_SETTINGS, runtimeSettingsSchema } from "@/lib/settings/runtime-contract";
import { isProjectArtStyleValue } from "./art-style";

export const projectCreationSettings = z.object({
  artStyle: z.string().refine(isProjectArtStyleValue),
  videoRatio: runtimeSettingsSchema.shape.videoGenerationRatio,
  videoResolution: runtimeSettingsSchema.shape.videoGenerationResolution,
  episodeTargetDurationSeconds: z.number().refine(isEpisodeTargetDurationSeconds),
}).partial().strict();

export type ProjectCreationSettings = z.infer<typeof projectCreationSettings>;
export type CreateProjectInput = { name: string; description?: string; config?: ProjectCreationSettings };

export const defaultProjectSettings = {
  artStyle: "american-comic",
  videoRatio: DEFAULT_RUNTIME_SETTINGS.videoGenerationRatio,
  videoResolution: DEFAULT_RUNTIME_SETTINGS.videoGenerationResolution,
  episodeTargetDurationSeconds: DEFAULT_EPISODE_TARGET_SECONDS,
} satisfies Required<ProjectCreationSettings>;
