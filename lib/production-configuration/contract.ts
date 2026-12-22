import { z } from "zod";
import { PRODUCTION_DEFAULTS_VERSION } from "./defaults-version";

const soundTiming = {
  startSeconds: z.number().finite().min(0).max(7200).optional(),
  endSeconds: z.number().finite().min(0).max(7200).optional(),
};
function validSoundTiming(value: { startSeconds?: number; endSeconds?: number }) {
  return value.endSeconds === undefined || value.startSeconds === undefined || value.endSeconds > value.startSeconds;
}
export const configuredSpeechLineSchema = z.object({
  originLineId: z.string().min(1).max(200).optional(),
  speaker: z.string().trim().min(1).max(120),
  content: z.string().trim().min(1).max(4000),
  delivery: z.enum(["dialogue", "voiceover", "inner_monologue"]),
  direction: z.string().max(2000).optional(),
  ...soundTiming,
}).strict().refine(validSoundTiming, "结束时间必须晚于开始时间");
export type ConfiguredSpeechLine = z.infer<typeof configuredSpeechLineSchema>;
export const configuredVoiceProfileSchema = z.object({
  speaker: z.string().trim().min(1).max(120),
  language: z.string().max(120),
  direction: z.string().max(2000),
  voicePresetId: z.string().min(1).max(200).optional(),
}).strict();
export const configuredEffectCueSchema = z.object({
  description: z.string().trim().min(1).max(2000),
  ...soundTiming,
}).strict().refine(validSoundTiming, "结束时间必须晚于开始时间");

export const soundPolicySchema = z
  .object({
    mode: z.enum(["native", "post", "silent"]),
    dialogue: z.boolean(),
    voiceover: z.boolean(),
    innerMonologue: z.boolean(),
    ambience: z.boolean(),
    effects: z.boolean(),
    music: z.enum(["off", "designed", "post"]),
    subtitles: z.enum(["post", "model", "off"]),
    voiceDirection: z.string().max(4000),
    ambienceDirection: z.string().max(4000),
    effectsDirection: z.string().max(4000),
    musicDirection: z.string().max(4000),
    speechLines: z.array(configuredSpeechLineSchema).max(100).optional(),
    voiceProfiles: z.array(configuredVoiceProfileSchema).max(50).optional(),
    effectCues: z.array(configuredEffectCueSchema).max(100).optional(),
  })
  .strict();
export type SoundPolicy = z.infer<typeof soundPolicySchema>;
export const DEFAULT_SOUND_POLICY: SoundPolicy = {
  mode: "native",
  dialogue: true,
  voiceover: true,
  innerMonologue: true,
  ambience: true,
  effects: true,
  music: "designed",
  subtitles: "post",
  voiceDirection: "",
  ambienceDirection: "",
  effectsDirection: "",
  musicDirection: "",
};
export const agentConfigurationSchema = z
  .object({
    name: z.string().max(120).optional(),
    responsibility: z.string().max(4000).optional(),
    taskScope: z.string().max(4000).optional(),
    systemInstructions: z.string().max(16000).optional(),
    styleRequirements: z.string().max(4000).optional(),
    examples: z.string().max(12000).optional(),
    templateZh: z.string().max(60000).optional(),
    templateEn: z.string().max(60000).optional(),
    acceptanceCriteria: z.string().max(4000).optional(),
    stopConditions: z.string().max(4000).optional(),
    qualityChecks: z.array(z.string().trim().min(1).max(500)).max(20).optional(),
    channelId: z.string().max(200).optional(),
    model: z.string().max(200).optional(),
    fallbackChannelId: z.string().max(200).optional(),
    fallbackModel: z.string().max(200).optional(),
    contextScopes: z
      .array(
        z.enum([
          "project_materials",
          "current_episode",
          "character_assets",
          "selected_shot",
        ]),
      )
      .max(4)
      .optional(),
    temperature: z.number().min(0).max(2).optional(),
    maxCorrections: z.number().int().min(0).max(2).optional(),
    disabledOperations: z.array(z.string().max(100)).max(50).optional(),
  })
  .strict()
  .refine(
    (value) => Boolean(value.fallbackChannelId) === Boolean(value.fallbackModel),
    "备用模型和渠道必须同时指定，或同时继承",
  );
export type AgentConfiguration = z.infer<typeof agentConfigurationSchema>;
export const workflowTemplateStepPolicySchema = z.object({
  key: z.string().trim().min(1).max(120),
  enabled: z.boolean(),
  dependsOn: z.array(z.string().trim().min(1).max(120)).max(64),
  retryable: z.boolean(),
  maxAttempts: z.number().int().min(1).max(10),
}).strict();
const workflowTemplatePoliciesSchema = z.record(
  z.string().trim().min(1).max(120),
  z.array(workflowTemplateStepPolicySchema).max(64),
);
export const workflowPolicySchema = z
  .object({
    retryMode: z.enum(["continue", "restart"]),
    requestTimeoutSeconds: z.number().int().min(10).max(3600),
    transportAttempts: z.number().int().min(1).max(5),
    maxCorrections: z.number().int().min(0).max(2),
    concurrency: z.number().int().min(1).max(8),
    templates: workflowTemplatePoliciesSchema.optional(),
  })
  .strict();
export const resolvedWorkflowPolicySchema = workflowPolicySchema.extend({
  templates: workflowTemplatePoliciesSchema.default({}),
  // Earlier tasks only captured the timeout. Missing values keep their original execution behavior.
  structuredOutputStreaming: z.boolean().optional(),
  screenplayClipMaxChars: z.number().int().min(400).max(4_000).optional(),
});
export const DEFAULT_WORKFLOW_POLICY: z.infer<typeof resolvedWorkflowPolicySchema> = {
  retryMode: "restart",
  requestTimeoutSeconds: 600,
  transportAttempts: 1,
  maxCorrections: 0,
  concurrency: 2,
  templates: {},
};
/** Historical frozen execution data. Live settings use managementConfigurationPatchSchema. */
export const productionConfigurationPatchSchema = z
  .object({
    sound: soundPolicySchema.partial().optional(),
    agents: z
      .record(z.string().min(1).max(100), agentConfigurationSchema)
      .optional(),
    workflow: workflowPolicySchema.partial().optional(),
  })
  .strict();
export type ProductionConfigurationPatch = z.infer<
  typeof productionConfigurationPatchSchema
>;
export type ProductionConfiguration = {
  sound: SoundPolicy;
  agents: Record<string, AgentConfiguration>;
  workflow: z.infer<typeof resolvedWorkflowPolicySchema>;
};
export const configurationScopeSchema = z.object({
  projectId: z.string().min(1).max(200).optional(),
  episodeId: z.string().min(1).max(200).optional(),
  panelId: z.string().min(1).max(200).optional(),
}).strict();
export type ConfigurationScope = z.infer<typeof configurationScopeSchema>;
export type ProductionConfigurationSnapshot = ProductionConfiguration & {
  defaultsVersion?: string;
  format: "production-configuration-v1";
  sources: Array<{ scopeKey: string; version: number; fields?: string[] }>;
};
export const configurationSnapshotSchema = z.object({
  defaultsVersion: z.literal(PRODUCTION_DEFAULTS_VERSION).optional(),
  format: z.literal("production-configuration-v1"),
  sound: soundPolicySchema,
  agents: z.record(z.string(), agentConfigurationSchema),
  workflow: resolvedWorkflowPolicySchema,
  sources: z.array(
    z.object({
      scopeKey: z.string(),
      version: z.number().int().nonnegative(),
      fields: z.array(z.string()).optional(),
    }),
  ),
});
export function configurationScopeKey(scope: ConfigurationScope) {
  if (scope.panelId && (!scope.episodeId || !scope.projectId))
    throw new Error("镜头设置必须包含所属项目和剧集");
  if (scope.episodeId && !scope.projectId)
    throw new Error("剧集设置必须包含所属项目");
  return scope.panelId
    ? `panel:${scope.panelId}`
    : scope.episodeId
      ? `episode:${scope.episodeId}`
      : scope.projectId
        ? `project:${scope.projectId}`
        : "user";
}
export function mergeProductionConfigurations(
  patches: ProductionConfigurationPatch[],
): ProductionConfiguration {
  const result: ProductionConfiguration = {
    sound: { ...DEFAULT_SOUND_POLICY },
    agents: {},
    workflow: { ...DEFAULT_WORKFLOW_POLICY, templates: {} },
  };
  for (const patch of patches) {
    Object.assign(result.sound, patch.sound);
    const workflowPatch = patch.workflow;
    if (workflowPatch) {
      const { templates, ...settings } = workflowPatch;
      Object.assign(result.workflow, settings);
      for (const [type, steps] of Object.entries(templates ?? {}))
        result.workflow.templates[type] = steps.map((step) => ({
          ...step,
          dependsOn: [...step.dependsOn],
        }));
    }
    for (const [key, value] of Object.entries(patch.agents ?? {}))
      result.agents[key] = { ...result.agents[key], ...value };
  }
  return result;
}
export function soundPolicyAudioMode(
  policy: SoundPolicy,
): "full" | "ambient_only" | "none" {
  if (policy.mode !== "native") return "none";
  if (policy.dialogue || policy.voiceover || policy.innerMonologue)
    return "full";
  return policy.ambience || policy.effects || policy.music === "designed"
    ? "ambient_only"
    : "none";
}

/** Shared contract for directors, prompt design and final video submission. */
export function soundPolicyInstructions(
  policy: SoundPolicy,
  locale: "zh" | "en" = "zh",
) {
  const en = locale === "en";
  const parts: string[] = [];
  if (policy.mode === "native") {
    const speech = policy.dialogue || policy.voiceover || policy.innerMonologue;
    const disabled = [
      !policy.dialogue && (en ? "dialogue" : "对白"),
      !policy.voiceover && (en ? "narration" : "旁白"),
      !policy.innerMonologue && (en ? "inner monologue" : "心声"),
      !policy.ambience && (en ? "ambience" : "环境声"),
      !policy.effects && (en ? "action effects" : "动作音效"),
    ].filter(Boolean);
    parts.push(en ? "Native audio." : "生成完整声画视频。");
    if (speech) {
      parts.push(en
        ? "Use clear, consistent voices. Perform only the given lines verbatim, once in order. Lip-sync visible dialogue only."
        : "给定台词按序逐字说一遍，声线清晰稳定，仅对白者对口型。");
    }
    if (disabled.length) parts.push(en
      ? `No ${disabled.join(", ")}.`
      : `不生成${disabled.join("、")}。`);
    const sync = [
      policy.ambience && (en ? "ambience" : "环境声"),
      policy.effects && (en ? "action effects" : "音效"),
    ].filter(Boolean);
    if (sync.length) parts.push(en
      ? `Sync ${sync.join(" and ")} to the scene.`
      : `${sync.join("、")}与画面同步。`);
    parts.push(policy.music === "designed"
      ? en ? "Use only specified music." : "仅使用指定配乐。"
      : en ? "No music." : "不生成配乐。");
  } else if (policy.mode === "post") {
    parts.push(en
      ? "Silent footage for dubbing. Preserve dialogue timing and lip-sync. No lip-sync for narration or thoughts."
      : "静音，保留对白时序与口型供后期配音，旁白和心声不做口型。");
  } else {
    parts.push(en ? "Silent footage, no audio." : "全程静音，无人声、环境声、音效或配乐。");
  }
  parts.push(policy.subtitles === "model"
    ? en ? "Subtitle only the approved lines. No titles or watermarks." : "仅为已有台词生成字幕，不加标题或水印。"
    : en ? "No subtitles, titles or watermarks." : "不生成字幕、标题或水印。");
  const directions = policy.mode === "native" ? [
    (policy.dialogue || policy.voiceover || policy.innerMonologue) && policy.voiceDirection,
    policy.ambience && policy.ambienceDirection,
    policy.effects && policy.effectsDirection,
    policy.music === "designed" && policy.musicDirection,
  ] : [];
  return [parts.join(en ? " " : ""), ...directions].filter(Boolean).join("\n");
}
