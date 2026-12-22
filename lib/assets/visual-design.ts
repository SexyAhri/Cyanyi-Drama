import { isProductionTextProtocol } from "@/lib/llm/text-protocol";
import { resolveFrozenTextProvider } from "@/lib/model-catalog/frozen-text";
import { requestOpenAiStructured } from "@/lib/llm/openai-structured";
import { PROMPT_IDS, renderPrompt, type PromptLocale } from "@/lib/prompts";
import { decryptSecret } from "@/lib/server/crypto";
import { accessibleChannelWhere } from "@/lib/server/channel-access";
import { prisma } from "@/lib/server/prisma";
import { markAssetDependentPanelsStale } from "@/lib/media/asset-dependencies";
import { structuredRequestOptions } from "@/lib/settings/runtime-contract";
import { loadUserRuntimeSettings } from "@/lib/settings/runtime-store";
import { getProjectArtStyleDirective } from "@/lib/projects/art-style";
import { ProjectAssetError } from "./project-store";
import {
  AssetVisualProfileSpecSchema,
  parseAssetVisualProfile,
  type AssetVisualProfile,
  type AssetVisualProfileSpec,
} from "./visual-profile";
import {
  findVisualProfileStoryWorldConflicts,
  getStoryWorldDirective,
  loadProjectAssetStoryWorldContext,
  storyWorldContextForPrompt,
} from "./story-world";
import { historyLimit, profileSummary, savedVersions, serializeVisualRevision } from "./visual-design-history";
import { normalizeAssetVisualProfileSpec } from "./visual-design-parser";

export {
  normalizeAssetVisualProfileSpec,
  parseAssetVisualDesignText,
} from "./visual-design-parser";

export type VisualDesignTargetType = "character" | "location" | "prop";

export async function generateProjectAssetVisualProfile(input: {
  userId: string;
  projectId: string;
  targetType: VisualDesignTargetType;
  targetId: string;
  channelId: string;
  model: string;
  locale?: PromptLocale;
  completeMissing?: boolean;
  candidate?: boolean;
  instruction?: string;
  expectedUpdatedAt?: string | null;
}) {
  const context = await loadVisualDesignContext(input);
  checkRevision(context.previous, input.expectedUpdatedAt);
  const complete = AssetVisualProfileSpecSchema.safeParse(context.previousVisualDesign);
  if (input.completeMissing && complete.success && context.previous) {
    return {
      target: { id: input.targetId, type: input.targetType, name: context.name },
      profile: context.previous,
    };
  }
  const storyWorld = await loadProjectAssetStoryWorldContext({
    userId: input.userId,
    projectId: input.projectId,
    assetName: context.name,
    assetFacts: context.facts,
  });
  const provider = await resolveDesignProvider(input);
  const basePrompt = renderPrompt({
    id: PROMPT_IDS.ASSET_VISUAL_DESIGN,
    locale: input.locale,
    variables: {
      asset_kind: localizedKind(input.targetType, input.locale),
      asset_name: context.name,
      asset_requirements: localizedAssetRequirements(
        input.targetType,
        input.locale,
      ),
      story_facts_json: JSON.stringify(context.facts, null, 2),
      previous_visual_design_json: JSON.stringify(
        context.previousVisualDesign,
        null,
        2,
      ),
      source_evidence_json: JSON.stringify(
        storyWorld.relatedSourceEvidence,
        null,
        2,
      ),
      story_world_context_json: JSON.stringify(
        storyWorldContextForPrompt(storyWorld),
        null,
        2,
      ),
      story_world_directive: getStoryWorldDirective(
        storyWorld.lock,
        input.locale === "en" ? "en" : "zh",
      ),
      project_style: getProjectArtStyleDirective(
        context.artStyle,
        input.locale === "en" ? "en" : "zh",
      ),
    },
  });
  const instruction = input.instruction?.trim();
  const direction = instruction && [
    input.locale === "en"
      ? "Apply these visual changes while preserving unrelated choices, story facts, era and output format."
      : "在保留其他已有设计、原文事实、时代约束和输出格式的前提下，按以下要求调整视觉设定。",
    instruction,
  ].join("\n");
  const prompt = direction ? {
    ...basePrompt,
    text: [basePrompt.text, direction].join("\n\n"),
    platformContract: [basePrompt.platformContract, direction].filter(Boolean).join("\n\n"),
  } : basePrompt;
  let result = await requestOpenAiStructured({
    ...provider,
    prompt,
    schema: AssetVisualProfileSpecSchema,
    maxCorrectionAttempts: 2,
    temperature: 0.35,
  });
  let spec = result.data;
  const traces = [result.trace];
  const initialConflicts = findVisualProfileStoryWorldConflicts(
    spec,
    storyWorld,
  );
  if (initialConflicts.length) {
    const correctionPrompt = {
      ...prompt,
      text: [
        prompt.text,
        "The previous candidate violated the project's story-era constraints. Correct the complete visual specification using the same source facts and constraints. Do not preserve incompatible previous choices.",
        `Conflicts to correct: ${initialConflicts.join(", ")}`,
        "Previous candidate:",
        result.outputText,
      ].join("\n\n"),
    };
    result = await requestOpenAiStructured({
      ...provider,
      prompt: correctionPrompt,
      schema: AssetVisualProfileSpecSchema,
      maxCorrectionAttempts: 2,
      temperature: 0.2,
    });
    traces.push(result.trace);
    spec = result.data;
    const remainingConflicts = findVisualProfileStoryWorldConflicts(
      spec,
      storyWorld,
    );
    if (remainingConflicts.length) {
      throw new ProjectAssetError(
        input.locale === "en"
          ? "The generated design still conflicts with the project's story era. The existing design was kept. Check the project visual era and try again."
          : `生成结果仍与项目故事时代冲突（${remainingConflicts.join("、")}），未覆盖原设定。请检查项目视觉时代后重试。`,
        422,
      );
    }
  }
  if (input.completeMissing && context.previousVisualDesign) {
    const previous = context.previousVisualDesign;
    spec = Object.fromEntries(Object.entries(spec).map(([key, value]) => {
      const existing = previous[key as keyof AssetVisualProfileSpec];
      return [key, typeof existing === "string" ? existing.trim() || value : Array.isArray(existing) && existing.length ? existing : value];
    })) as AssetVisualProfileSpec;
  }
  // Older clients and assistant actions can still initialize a blank asset.
  // A redesign of an existing profile is always staged for review.
  const candidate = !input.completeMissing && (input.candidate || Boolean(context.previous));
  const profile = await persistVisualProfile({
    ...input,
    context,
    candidate,
    source: "model",
    spec,
    projectArtStyle: context.artStyle,
    storyWorld: storyWorld.lock,
    promptTrace: {
      ...result.trace,
      tokenUsage: traces.every(trace => trace.tokenUsage != null) ? traces.reduce((total, trace) => ({
        inputTokens: total.inputTokens + trace.tokenUsage!.inputTokens,
        outputTokens: total.outputTokens + trace.tokenUsage!.outputTokens,
        totalTokens: total.totalTokens + trace.tokenUsage!.totalTokens,
      }), { inputTokens: 0, outputTokens: 0, totalTokens: 0 }) : null,
      correctionAttempts: traces.reduce((total, trace) => total + (trace.correctionAttempts ?? 0), 0) + traces.length - 1,
      ...(traces.length > 1 ? { phases: traces } : {}),
      rawOutput: result.outputText,
      ...(initialConflicts.length
        ? { storyEraCorrection: initialConflicts }
        : {}),
    },
  });
  return {
    target: {
      id: input.targetId,
      type: input.targetType,
      name: context.name,
    },
    profile,
    ...(candidate ? { candidate: true, baseUpdatedAt: context.previous?.updatedAt ?? null } : {}),
  };
}

export async function saveProjectAssetVisualProfile(input: {
  userId: string;
  projectId: string;
  targetType: VisualDesignTargetType;
  targetId: string;
  spec: unknown;
  expectedUpdatedAt?: string | null;
  candidateWorkflowId?: string;
}) {
  const context = await loadVisualDesignContext(input);
  checkRevision(context.previous, input.expectedUpdatedAt);
  const spec = normalizeAssetVisualProfileSpec(input.spec);
  if (!Object.values(spec).some((value) => value.length))
    throw new ProjectAssetError("请先填写视觉设定", 400);
  let candidate: AssetVisualProfile | undefined;
  if (input.candidateWorkflowId) {
    const run = await prisma.workflowRun.findFirst({
      where: { ...candidateScope(input), id: input.candidateWorkflowId },
      select: { output: true },
    });
    candidate = currentCandidate(run?.output, context.previous);
    if (!candidate) throw revisionConflict();
    if (JSON.stringify(normalizeAssetVisualProfileSpec(candidate.spec)) !== JSON.stringify(spec))
      candidate = undefined;
  }
  const storyWorld = await loadProjectAssetStoryWorldContext({
    userId: input.userId,
    projectId: input.projectId,
    assetName: context.name,
    assetFacts: context.facts,
  });
  if (candidate && (
    (candidate.projectArtStyle ?? "") !== (context.artStyle ?? "") ||
    candidate.storyWorld?.setting !== storyWorld.lock.setting ||
    candidate.storyWorld?.customDirective !== storyWorld.lock.customDirective
  )) throw new ProjectAssetError("项目画风或故事时代已发生变化，请按照最新设置重新设计。", 409);
  return persistVisualProfile({
    ...input,
    context,
    source: candidate ? "model" : "manual",
    model: candidate?.model,
    promptTrace: candidate?.promptTrace,
    spec,
    projectArtStyle: context.artStyle,
    storyWorld: storyWorld.lock,
  });
}

type VisualTarget = {
  userId: string;
  projectId: string;
  targetType: VisualDesignTargetType;
  targetId: string;
};

function candidateScope({ userId, projectId, targetType, targetId }: VisualTarget) {
  return { userId, projectId, targetType, targetId, workflowType: "asset-visual-design", status: "succeeded" };
}

function currentCandidate(output: unknown, previous?: AssetVisualProfile) {
  if (!output || typeof output !== "object" || !("candidate" in output) || output.candidate !== true ||
      !("baseUpdatedAt" in output) || output.baseUpdatedAt !== (previous?.updatedAt ?? null) ||
      !("profile" in output)) return;
  const profile = parseAssetVisualProfile(output.profile);
  if (profile?.source === "model") return profile;
}

function revisionConflict() {
  return new ProjectAssetError("设定或候选稿已变化，请重新打开后对照最新版本。", 409);
}

function checkRevision(previous: AssetVisualProfile | undefined, expected?: string | null) {
  if (expected !== undefined && expected !== (previous?.updatedAt ?? null)) throw revisionConflict();
}

export async function getVisualDesignVersions(input: VisualTarget) {
  const context = await loadVisualDesignContext(input);
  const runs = await prisma.workflowRun.findMany({
    where: candidateScope(input),
    select: { id: true, output: true },
    orderBy: { createdAt: "desc" },
    take: historyLimit,
  });
  return {
    updatedAt: context.previous?.updatedAt ?? null,
    history: savedVersions(parseValue(context.visualProfileJson)),
    candidates: runs.flatMap((run) => {
      const profile = currentCandidate(run.output, context.previous);
      return profile ? [{ workflowId: run.id, profile: profileSummary(profile) }] : [];
    }),
  };
}

function visualState(value: string | null) {
  const previous = parseAssetVisualProfile(parseValue(value));
  return { visualProfileJson: value ?? null, previous, previousVisualDesign: previous?.spec ?? null };
}

async function loadVisualDesignContext(input: VisualTarget) {
  const project = await prisma.project.findFirst({
    where: { id: input.projectId, userId: input.userId },
    select: { config: { select: { artStyle: true } } },
  });
  if (!project) throw new ProjectAssetError("项目不存在", 404);
  if (input.targetType === "character") {
    const entity = await prisma.novelCharacter.findFirst({
      where: { id: input.targetId, projectId: input.projectId },
      select: {
        name: true,
        aliases: true,
        introduction: true,
        profileJson: true,
        visualProfileJson: true,
      },
    });
    if (!entity) throw new ProjectAssetError("角色不存在", 404);
    return {
      name: entity.name,
      artStyle: project.config?.artStyle,
      facts: {
        introduction: entity.introduction,
        aliases: parseValue(entity.aliases),
        profile: parseValue(entity.profileJson),
      },
      ...visualState(entity.visualProfileJson),
    };
  }
  if (input.targetType === "location") {
    const entity = await prisma.novelLocation.findFirst({
      where: { id: input.targetId, projectId: input.projectId },
      select: { name: true, summary: true, visualProfileJson: true },
    });
    if (!entity) throw new ProjectAssetError("场景不存在", 404);
    return {
      name: entity.name,
      artStyle: project.config?.artStyle,
      facts: { summary: entity.summary },
      ...visualState(entity.visualProfileJson),
    };
  }
  const entity = await prisma.novelProp.findFirst({
    where: { id: input.targetId, projectId: input.projectId },
    select: {
      name: true,
      summary: true,
      metadataJson: true,
      visualProfileJson: true,
    },
  });
  if (!entity) throw new ProjectAssetError("道具不存在", 404);
  return {
    name: entity.name,
    artStyle: project.config?.artStyle,
    facts: {
      summary: entity.summary,
      metadata: parseValue(entity.metadataJson),
    },
    ...visualState(entity.visualProfileJson),
  };
}

async function persistVisualProfile(input: {
  context: Awaited<ReturnType<typeof loadVisualDesignContext>>;
  candidate?: boolean;
  userId: string;
  projectId: string;
  targetType: VisualDesignTargetType;
  targetId: string;
  source: "model" | "manual";
  spec: AssetVisualProfileSpec;
  projectArtStyle?: string;
  storyWorld?: AssetVisualProfile["storyWorld"];
  model?: string;
  promptTrace?: Record<string, unknown>;
}) {
  const { name, visualProfileJson, previous } = input.context;
  const timestamp = Math.max(Date.now(), (Date.parse(previous?.updatedAt ?? "") || 0) + 1);
  const profile: AssetVisualProfile = {
    version: 1,
    source: input.source,
    ...(input.model ? { model: input.model } : {}),
    updatedAt: new Date(timestamp).toISOString(),
    spec: input.spec,
    ...(input.projectArtStyle
      ? { projectArtStyle: input.projectArtStyle }
      : {}),
    ...(input.storyWorld ? { storyWorld: input.storyWorld } : {}),
    ...(input.promptTrace ? { promptTrace: input.promptTrace } : {}),
  };
  if (input.candidate) return profile;
  const data = { visualProfileJson: serializeVisualRevision(parseValue(visualProfileJson), profile) };
  const where = { id: input.targetId, projectId: input.projectId, name, visualProfileJson };
  await prisma.$transaction(async (tx) => {
    const result = input.targetType === "character"
      ? await tx.novelCharacter.updateMany({ where, data })
      : input.targetType === "location"
        ? await tx.novelLocation.updateMany({ where, data })
        : await tx.novelProp.updateMany({ where, data });
    if (result.count !== 1) throw revisionConflict();
    await markAssetDependentPanelsStale(tx, {
      userId: input.userId,
      projectId: input.projectId,
      assets: [{ kind: input.targetType, assetId: input.targetId, name, fields: ["visual_profile"] }],
    });
  }, { timeout: 30_000 }).catch((error: unknown) => {
    if (error instanceof Error && error.message === "分镜已在其他页面更新，请重新载入后再保存。")
      throw new ProjectAssetError(error.message, 409);
    throw error;
  });
  return profile;
}

async function resolveDesignProvider(input: {
  userId: string;
  projectId?: string;
  channelId: string;
  model: string;
}) {
  const frozen = await resolveFrozenTextProvider(input);
  if (frozen) return frozen;

  const channel = await prisma.channel.findFirst({
    where: accessibleChannelWhere(input.userId, input.channelId),
  });
  if (!channel) throw new ProjectAssetError("分析渠道不存在", 404);
  if (
    !isProductionTextProtocol(channel.protocol)
  )
    throw new ProjectAssetError("视觉设计需要 OpenAI Chat/Responses、Anthropic、Gemini 或火山方舟渠道", 400);
  const configuredModel = await prisma.providerModel.findFirst({
    where: { channelId: input.channelId, modelId: input.model, selected: true },
    select: { id: true },
  });
  if (!configuredModel) throw new ProjectAssetError("分析模型未配置", 400);
  const apiKeys = parseApiKeys(channel.encryptedApiKeys);
  if (!apiKeys.length) throw new ProjectAssetError("分析渠道缺少 API Key", 400);
  const runtimeSettings = await loadUserRuntimeSettings(input.userId);
  return {
    protocol: channel.protocol,
    baseUrl: channel.baseUrl,
    billing: { userId: input.userId, projectId: input.projectId },
    channelId: input.channelId,
    apiKeys,
    model: input.model,
    ...structuredRequestOptions(runtimeSettings),
  };
}

function localizedKind(kind: VisualDesignTargetType, locale?: PromptLocale) {
  if (locale === "en") return kind;
  if (kind === "character") return "角色";
  if (kind === "location") return "场景";
  return "道具";
}

function localizedAssetRequirements(
  targetType: VisualDesignTargetType,
  locale?: PromptLocale,
) {
  const english = locale === "en";
  if (targetType === "character")
    return english
      ? "Character profile: lock facial structure, hair, body proportions, era-compatible layered wardrobe, footwear, accessories, and stable identifiers. Separate permanent identity from episode-specific injury, emotion, action, or costume state."
      : "角色设定：锁定脸型五官、发式、体型比例、符合时代的服装层次、鞋履配饰和稳定识别点；永久身份与本集伤势、情绪、动作或临时换装必须分开。";
  if (targetType === "location")
    return english
      ? "Location profile: define reusable spatial topology and scale, parent/sub-area relationships, entrances, foreground/midground/background, fixed architecture or terrain, era-compatible materials and craft, primary practical light sources, and repeatable landmarks. Do not turn weather, time of day, damage, temporary dressing, or an episode event into permanent identity."
      : "场景设定：明确可复用的空间拓扑与尺度、父级/子区域关系、出入口、前中后景、固定建筑或地貌、符合时代的材料与工艺、主要实际光源和可重复地标；不得把天气、昼夜、战损、临时陈设或本集事件当成永久身份。";
  return english
    ? "Prop profile: lock silhouette, real-world scale, operable parts, era-compatible construction, material and craft, surface wear, colors, ornament, ownership or ability rules, and stable identifiers. Separate permanent design from current holder, open/closed state, damage, activation, or other episode state."
    : "道具设定：锁定轮廓、实际比例、可动部件、符合时代的结构、材质与工艺、表面磨损、配色装饰、归属或能力规则和稳定识别点；永久设计与当前持有者、开合、破损、激活等本集状态必须分开。";
}

function parseValue(value: string | null) {
  try {
    return value ? (JSON.parse(value) as unknown) : null;
  } catch {
    return null;
  }
}

function parseApiKeys(value: string) {
  try {
    const parsed: unknown = JSON.parse(decryptSecret(value));
    return Array.isArray(parsed)
      ? parsed.filter(
          (item): item is string =>
            typeof item === "string" && Boolean(item.trim()),
        )
      : [];
  } catch {
    return [];
  }
}
