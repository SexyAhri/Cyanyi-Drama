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
}) {
  const context = await loadVisualDesignContext(input);
  const complete = AssetVisualProfileSpecSchema.safeParse(context.previousVisualDesign);
  if (input.completeMissing && complete.success) {
    return {
      target: { id: input.targetId, type: input.targetType, name: context.name },
      profile: { version: 1, source: "model", updatedAt: new Date().toISOString(), spec: complete.data, projectArtStyle: context.artStyle } as AssetVisualProfile,
    };
  }
  const storyWorld = await loadProjectAssetStoryWorldContext({
    userId: input.userId,
    projectId: input.projectId,
    assetName: context.name,
    assetFacts: context.facts,
  });
  const provider = await resolveDesignProvider(input);
  const prompt = renderPrompt({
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
  const profile = await persistVisualProfile({
    ...input,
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
  };
}

export async function saveProjectAssetVisualProfile(input: {
  userId: string;
  projectId: string;
  targetType: VisualDesignTargetType;
  targetId: string;
  spec: unknown;
}) {
  const context = await loadVisualDesignContext(input);
  const storyWorld = await loadProjectAssetStoryWorldContext({
    userId: input.userId,
    projectId: input.projectId,
    assetName: context.name,
    assetFacts: context.facts,
  });
  const spec = normalizeAssetVisualProfileSpec(input.spec);
  return persistVisualProfile({
    ...input,
    source: "manual",
    spec,
    projectArtStyle: context.artStyle,
    storyWorld: storyWorld.lock,
  });
}

async function loadVisualDesignContext(input: {
  userId: string;
  projectId: string;
  targetType: VisualDesignTargetType;
  targetId: string;
}) {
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
      previousVisualDesign:
        parseAssetVisualProfile(parseValue(entity.visualProfileJson))?.spec ?? null,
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
      previousVisualDesign:
        parseAssetVisualProfile(parseValue(entity.visualProfileJson))?.spec ?? null,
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
    previousVisualDesign:
      parseAssetVisualProfile(parseValue(entity.visualProfileJson))?.spec ?? null,
  };
}

async function persistVisualProfile(input: {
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
  const profile: AssetVisualProfile = {
    version: 1,
    source: input.source,
    ...(input.model ? { model: input.model } : {}),
    updatedAt: new Date().toISOString(),
    spec: input.spec,
    ...(input.projectArtStyle
      ? { projectArtStyle: input.projectArtStyle }
      : {}),
    ...(input.storyWorld ? { storyWorld: input.storyWorld } : {}),
    ...(input.promptTrace ? { promptTrace: input.promptTrace } : {}),
  };
  const data = { visualProfileJson: JSON.stringify(profile) };
  let assetName: string | undefined;
  if (input.targetType === "character") {
    const asset = await prisma.novelCharacter.findFirst({ where: { id: input.targetId, projectId: input.projectId }, select: { name: true } });
    assetName = asset?.name;
    await prisma.novelCharacter.updateMany({
      where: { id: input.targetId, projectId: input.projectId },
      data,
    });
  } else if (input.targetType === "location") {
    const asset = await prisma.novelLocation.findFirst({ where: { id: input.targetId, projectId: input.projectId }, select: { name: true } });
    assetName = asset?.name;
    await prisma.novelLocation.updateMany({
      where: { id: input.targetId, projectId: input.projectId },
      data,
    });
  } else {
    const asset = await prisma.novelProp.findFirst({ where: { id: input.targetId, projectId: input.projectId }, select: { name: true } });
    assetName = asset?.name;
    await prisma.novelProp.updateMany({
      where: { id: input.targetId, projectId: input.projectId },
      data,
    });
  }
  if (assetName)
    await markAssetDependentPanelsStale(prisma, {
      userId: input.userId,
      projectId: input.projectId,
      assets: [{ kind: input.targetType, name: assetName, fields: ["visual_profile"] }],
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
