import { shotBindingsCurrent } from "./shot-binding-check";
import { isProductionTextProtocol } from "@/lib/llm/text-protocol";
import { resolveFrozenTextProvider } from "@/lib/model-catalog/frozen-text";
import { jsonrepair } from "jsonrepair";
import { z } from "zod";
import { listOwnedProjectMediaAssets } from "@/lib/assets/project-store";
import { currentProductionConfiguration, withProductionConfiguration } from "@/lib/production-configuration/context";
import { resolveProductionConfiguration } from "@/lib/production-configuration/store";
import { DEFAULT_SOUND_POLICY, soundPolicyInstructions } from "@/lib/production-configuration/contract";

import {
  compileAssetVisualProfile,
  parseAssetVisualProfile,
} from "@/lib/assets/visual-profile";
import { requestOpenAiText, requestOpenAiStructured } from "@/lib/llm/openai-structured";
import { spatialAuditContentSchema, type SpatialAudit } from "./visual-review-contract";
import { getProjectArtStylePrompt } from "@/lib/projects/art-style";
import { PROMPT_IDS, renderPrompt, type PromptLocale } from "@/lib/prompts";
import { accessibleChannelWhere } from "@/lib/server/channel-access";
import { decryptSecret } from "@/lib/server/crypto";
import { prisma } from "@/lib/server/prisma";
import { structuredRequestOptions } from "@/lib/settings/runtime-contract";
import { loadUserRuntimeSettings } from "@/lib/settings/runtime-store";
import { withProductionRules } from "@/lib/prompts/production-rules";
import { resolveVideoAudio, visualVideoPrompt } from "./director-prompt-locks";
import { validateSceneDialoguePrompt } from "@/lib/production/story-quality-contract";
import { videoPromptHeading } from "@/lib/production/initial-video-prompt";
import { captureVideoTarget, prepareImageDirection, prepareVideoDirection } from "./video-prompt-direction";
import { StoryboardPromptDesignError, type VideoPromptOptions } from "./video-prompt-options";
import { mentionToken, shotPromptMentions } from "./video-prompt-mentions";
import { shotVideoVoices, videoVoiceLinesSelect } from "./video-voice-references";

export { StoryboardPromptDesignError };

export type StoryboardMediaPromptKind = "image" | "video";
export type StoryboardVideoMode = "reference" | "first-last";
export type StoryboardMediaPromptDesign = {
  prompt: string;
  designNotes: string[];
  continuitySafeguards: string[];
  spatialAudit?: SpatialAudit;
};

export type StoryboardPromptInput = {
  userId: string;
  projectId: string;
  episodeId: string;
  panelId: string;
  channelId: string;
  model: string;
  kind: StoryboardMediaPromptKind;
  mode?: StoryboardVideoMode;
  currentPrompt?: string;
  videoOptions?: VideoPromptOptions;
  locale?: PromptLocale;
  capturedContext?: StoryboardPromptContext;
};

// Called by the workflow store at submission, never accepted from public request bodies.
export async function captureStoryboardPromptContext(input: {
  userId: string; projectId: string; episodeId: string; panelId: string;
  videoOptions?: VideoPromptOptions;
}) {
  const panel = await prisma.storyboardPanel.findFirst({
    where: {
      id: input.panelId,
      storyboard: {
        projectId: input.projectId,
        episodeId: input.episodeId,
        project: { userId: input.userId },
      },
    },
    select: {
      id: true,
      storyboardId: true,
      panelIndex: true,
      sceneNumber: true,
      shotType: true,
      cameraMove: true,
      description: true,
      locationName: true,
      charactersJson: true,
      propsJson: true,
      imagePrompt: true,
      videoPrompt: true,
      firstLastFramePrompt: true,
      durationSeconds: true,
      subtitleText: true,
      speakingCharacter: true,
      lipSyncText: true,
      voiceoverText: true,
      startStateJson: true,
      endStateJson: true,
      motionBeatsJson: true,
      worldContextJson: true,
      vfxCuesJson: true,
      sfxCuesJson: true,
      actingNotesJson: true,
      photographyRules: true,
      sourceEvidenceJson: true,
      imageAssetId: true,
      videoAssetId: true,
      linkedToNextPanel: true,
      voiceLines: { where: { episodeId: input.episodeId }, orderBy: { lineIndex: "asc" },
        select: { id: true, lineIndex: true, ...videoVoiceLinesSelect } },
    },
  });
  if (!panel) throw new StoryboardPromptDesignError("分镜格不存在", 404);

  if (!await shotBindingsCurrent(input, panel.worldContextJson))
    throw new StoryboardPromptDesignError("关联资产已更名或替换，请先核对分镜资产。", 409);
  const [project, adjacent] = await Promise.all([
    prisma.project.findFirst({
      where: { id: input.projectId, userId: input.userId },
      select: { config: { select: { artStyle: true } } },
    }),
    prisma.storyboardPanel.findMany({
      where: {
        storyboardId: panel.storyboardId,
        panelIndex: { in: [panel.panelIndex - 1, panel.panelIndex + 1] },
      },
      orderBy: { panelIndex: "asc" },
      select: {
        id: true,
        panelIndex: true,
        shotType: true,
        cameraMove: true,
        description: true,
        locationName: true,
        charactersJson: true,
        propsJson: true,
        startStateJson: true,
        endStateJson: true,
        imageAssetId: true,
      },
    }),
  ]);
  if (!project) throw new StoryboardPromptDesignError("项目不存在", 404);
  const characters = parseStringList(panel.charactersJson);
  const props = parseStringList(panel.propsJson);
  const assetProfiles = await loadAssetProfiles({
    projectId: input.projectId,
    characters,
    props,
    locationName: panel.locationName,
  });
  const target = input.videoOptions?.target;
  const voiceReferences = shotVideoVoices(input, DEFAULT_SOUND_POLICY, panel.voiceLines).map(({ speaker }) => speaker);
  const voiceLines = panel.voiceLines?.map(({ id, lineIndex, speaker, content, delivery }) =>
    ({ id, lineIndex, speaker, content, delivery })) ?? [];
  return {
    userId: input.userId, projectId: input.projectId, episodeId: input.episodeId,
    panel: { ...panel, voiceLines }, adjacent, project, assetProfiles, voiceReferences,
    ...(target && { videoTarget: await captureVideoTarget(input.userId, target, panel.durationSeconds) }),
  };
}

export type StoryboardPromptContext = Awaited<ReturnType<typeof captureStoryboardPromptContext>>;

export async function resolveStoryboardPromptContext(input: {
  userId: string; projectId: string; episodeId: string; panelId: string;
  videoOptions?: VideoPromptOptions;
  capturedContext?: StoryboardPromptContext;
}) {
  const context = input.capturedContext;
  if (!context) return captureStoryboardPromptContext(input);
  if (context.userId !== input.userId || context.projectId !== input.projectId ||
    context.episodeId !== input.episodeId || context.panel.id !== input.panelId)
    throw new StoryboardPromptDesignError("镜头快照范围不匹配", 403);
  // Recheck access, but do not reread mutable production facts or selected media IDs.
  const allowed = await prisma.storyboardPanel.findFirst({
    where: { id: input.panelId, storyboard: { projectId: input.projectId, episodeId: input.episodeId, project: { userId: input.userId } } },
    select: { id: true },
  });
  if (!allowed) throw new StoryboardPromptDesignError("分镜格不存在", 404);
  return context;
}

export async function designStoryboardMediaPrompt(input: StoryboardPromptInput) {
  const { panel, adjacent, project, assetProfiles, videoTarget, voiceReferences } = await resolveStoryboardPromptContext(input);
  const provider = await resolvePromptDesignProvider(input);
  const configuration = currentProductionConfiguration()?.snapshot ?? await resolveProductionConfiguration(input.userId, input);
  const referenceAssetIds = input.kind === "video" && (input.mode === "first-last" || videoTarget?.maxReferenceImages !== 0)
    ? promptReferenceAssetIds(panel, adjacent, input.mode) : [];
  const references = await listOwnedProjectMediaAssets(input.userId, input.projectId, referenceAssetIds, ["image"]);
  const imageUrls = referenceAssetIds.map((id) => references.find((asset) => asset.id === id)!.url);
  const locale = input.locale === "en" ? "en" : "zh";
  const mode = input.kind === "video" ? input.mode ?? "reference" : "keyframe";
  const dialogueLedger = resolveVideoAudio("", {
    ...(panel.voiceLines?.length ? { voiceLines: panel.voiceLines } : panel),
    soundPolicy: configuration.sound,
  }).lines;
  const enabledSpeech = configuration.sound.mode === "native" ? dialogueLedger.filter(line =>
    line.delivery === "dialogue" ? configuration.sound.dialogue : line.delivery === "inner_monologue" ? configuration.sound.innerMonologue : configuration.sound.voiceover) : [];
  const currentPrompt =
    input.currentPrompt?.trim() ||
    (input.kind === "image"
      ? panel.imagePrompt
      : mode === "first-last"
        ? panel.firstLastFramePrompt || panel.videoPrompt
        : panel.videoPrompt) ||
    panel.description ||
    "";
  const imageDirection = input.kind === "image" && input.videoOptions
    ? prepareImageDirection({ options: input.videoOptions, prompt: input.currentPrompt ?? currentPrompt, locale })
    : undefined;
  const direction = input.kind === "video" ? prepareVideoDirection({
    options: input.videoOptions ?? { style: "auto", operation: "redesign" },
    prompt: input.currentPrompt ?? currentPrompt, target: videoTarget,
    heading: videoPromptHeading(project.config?.artStyle, panel.locationName, locale), shotType: panel.shotType || panel.cameraMove,
    frameCount: imageUrls.length, durationSeconds: panel.durationSeconds, beats: parseJson(panel.motionBeatsJson), locale,
    speakers: configuration.sound.mode === "post" || (configuration.sound.mode === "native" && configuration.sound.dialogue)
      ? dialogueLedger.filter(line => line.delivery === "dialogue").map(({ speaker, startSeconds, endSeconds }) =>
        ({ speaker, startSeconds, endSeconds }))
      : [],
  }) : undefined;
  const basePrompt = renderPrompt({
    id: PROMPT_IDS.STORYBOARD_MEDIA_PROMPT_DESIGN,
    locale,
    variables: {
      media_kind: input.kind === "image" ? (locale === "en" ? "image" : "图片") : locale === "en" ? "video" : "视频",
      generation_mode: mode === "reference" && !referenceAssetIds.length
        ? locale === "en" ? "text to video" : "文生视频"
        : localizedMode(mode, locale),
      project_style: getProjectArtStylePrompt(project.config?.artStyle, locale),
      current_shot_json: JSON.stringify(serializePanel(panel), null, 2),
      adjacent_shots_json: JSON.stringify(adjacent.map(serializePanel), null, 2),
      asset_profiles_json: JSON.stringify(assetProfiles, null, 2),
      current_prompt: (input.kind === "video" ? visualVideoPrompt(currentPrompt) : currentPrompt) || (locale === "en" ? "Not supplied" : "未提供"),
      reference_frames_json: JSON.stringify(referenceAssetIds.map((assetId, index) => ({ imageNumber: index + 1, assetId, role: index === 0 ? "first_frame" : "last_frame" }))),
    },
  });
  const prompt = input.kind === "video"
    ? withProductionRules(basePrompt, "video-prompt-generation")
    : basePrompt;
  const mentions = direction && shotPromptMentions({
    characters: assetProfiles.characters.map(({ name }) => name), locationName: assetProfiles.location?.name ?? null,
    props: assetProfiles.props.map(({ name }) => name),
  }, (voiceReferences ?? []).filter(speaker => enabledSpeech.some(line => line.speaker === speaker)));
  const constraints = direction
    ? [soundPolicyInstructions(configuration.sound, locale), direction.instructions, mentions?.length ? (locale === "en"
      ? `Use these exact @ asset names when they appear and # voice names only when the corresponding person speaks. Keep the markers and names unchanged. Available references: ${JSON.stringify(mentions.map(mentionToken))}.`
      : `提到本镜绑定的角色、场景、道具时使用对应 @素材名，发声段可用对应 #说话人 指定音色。沿用原名和标记，不造新引用。可选引用 ${JSON.stringify(mentions.map(mentionToken))}。`) : ""].filter(Boolean).join("\n\n")
    : imageDirection?.instructions;
  if (constraints) {
    prompt.platformContract = [prompt.platformContract, constraints].filter(Boolean).join("\n\n");
    prompt.text += `\n\n${constraints}`;
  }
  const result = await withProductionConfiguration(input.userId, configuration, () => imageUrls.length
    ? requestOpenAiStructured({ ...provider, prompt, imageUrls, requireVisionModel: true, temperature: 0.35,
      schema: z.object({ prompt: z.string().trim().min(1).max(12000),
        designNotes: z.array(z.string().trim().min(1).max(600)).max(16),
        continuitySafeguards: z.array(z.string().trim().min(1).max(600)).max(16),
        spatialAudit: spatialAuditContentSchema }).strict(),
    })
    : requestOpenAiText({ ...provider, prompt, temperature: 0.35 }));
  const design: StoryboardMediaPromptDesign = "data" in result
    ? { ...result.data, spatialAudit: { ...result.data.spatialAudit, referenceAssetIds } }
    : parseStoryboardMediaPromptDesignText(result.text);
  if (imageDirection) design.prompt = imageDirection.apply(design.prompt);
  if (direction) {
    // Store only editable directions. The preview and production request compile
    // the same approved speech and sound policy from the shot at submission time.
    design.prompt = visualVideoPrompt(design.prompt);
    if (!design.prompt) throw new StoryboardPromptDesignError(locale === "en" ? "Missing shot description" : "未生成镜头画面描述", 422);
    design.prompt = direction.apply(design.prompt, design.designNotes);
    const includesScript = enabledSpeech.some(({ speaker, content }) =>
      [`${speaker}：${content}`, `${speaker}: ${content}`, `${speaker}:${content}`,
        `“${content}”`, `"${content}"`, `「${content}」`].some(phrase => design.prompt.includes(phrase)));
    if (includesScript) {
      const dialogueIssues = validateSceneDialoguePrompt(design.prompt, enabledSpeech);
      if (dialogueIssues.length) throw new StoryboardPromptDesignError(`${locale === "en" ? "Dialogue coverage or order differs from the approved lines" : "提示词与已确认台词的顺序、内容或说话人不一致"}：${dialogueIssues.map(issue => issue.message).join("；")}`, 422);
    }
  }
  return {
    design,
    rawOutput: result.outputText,
    trace: result.trace,
  };
}

export function promptReferenceAssetIds(
  panel: { panelIndex: number; imageAssetId: string | null },
  adjacent: { panelIndex: number; imageAssetId: string | null }[],
  mode?: StoryboardVideoMode,
) {
  const first = panel.imageAssetId;
  if (mode !== "first-last") return first ? [first] : [];
  const last = adjacent.find((item) => item.panelIndex === panel.panelIndex + 1)?.imageAssetId;
  if (!first || !last) throw new StoryboardPromptDesignError("首尾帧设计需要当前镜头和下一镜头已采用的关键帧", 409);
  return [first, last];
}

export function parseStoryboardMediaPromptDesignText(
  value: string,
): StoryboardMediaPromptDesign {
  const raw = value.trim();
  const parsed = parseDesignJson(raw);
  if (parsed) {
    const prompt = textValue(parsed.prompt);
    return {
      prompt: prompt || raw,
      designNotes: stringList(parsed.designNotes),
      continuitySafeguards: stringList(parsed.continuitySafeguards),
    };
  }
  return {
    prompt: stripMarkdownFence(raw),
    designNotes: [],
    continuitySafeguards: [],
  };
}

export async function resolvePromptDesignProvider(input: {
  userId: string;
  projectId?: string;
  episodeId?: string;
  channelId: string;
  model: string;
}) {
  const frozen = await resolveFrozenTextProvider(input);
  if (frozen) return frozen;

  const channel = await prisma.channel.findFirst({
    where: accessibleChannelWhere(input.userId, input.channelId),
  });
  if (!channel) throw new StoryboardPromptDesignError("分析渠道不存在", 404);
  if (
    !isProductionTextProtocol(channel.protocol)
  )
    throw new StoryboardPromptDesignError("提示词设计需要 OpenAI Chat/Responses、Anthropic、Gemini 或火山方舟渠道");
  const configuredModel = await prisma.providerModel.findFirst({
    where: { channelId: input.channelId, modelId: input.model, selected: true },
  });
  if (!configuredModel)
    throw new StoryboardPromptDesignError("分析模型未配置");
  const apiKeys = parseApiKeys(channel.encryptedApiKeys);
  if (!apiKeys.length)
    throw new StoryboardPromptDesignError("分析渠道缺少 API Key");
  const settings = await loadUserRuntimeSettings(input.userId);
  return {
    protocol: channel.protocol,
    baseUrl: channel.baseUrl,
    billing: { userId: input.userId, projectId: input.projectId, episodeId: input.episodeId },
    channelId: input.channelId,
    apiKeys,
    model: input.model,
    ...structuredRequestOptions(settings),
  };
}

async function loadAssetProfiles(input: {
  projectId: string;
  characters: string[];
  props: string[];
  locationName: string | null;
}) {
  const [characters, location, props] = await Promise.all([
    input.characters.length
      ? prisma.novelCharacter.findMany({
          where: { projectId: input.projectId, name: { in: input.characters } },
          select: { name: true, visualProfileJson: true },
        })
      : [],
    input.locationName
      ? prisma.novelLocation.findFirst({
          where: { projectId: input.projectId, name: input.locationName },
          select: { name: true, visualProfileJson: true },
        })
      : null,
    input.props.length
      ? prisma.novelProp.findMany({
          where: { projectId: input.projectId, name: { in: input.props } },
          select: { name: true, visualProfileJson: true },
        })
      : [],
  ]);
  return {
    characters: characters.map(profileRecord),
    location: location ? profileRecord(location) : null,
    props: props.map(profileRecord),
  };
}

function profileRecord(input: { name: string; visualProfileJson: string | null }) {
  const profile = parseAssetVisualProfile(parseJson(input.visualProfileJson));
  return {
    name: input.name,
    confirmedVisualProfile: compileAssetVisualProfile(profile) || null,
  };
}

export function serializePanel(panel: Record<string, unknown>) {
  const world = parseJson(valueString(panel.worldContextJson));
  if (world && typeof world === "object" && "assetBindings" in world) Reflect.deleteProperty(world, "assetBindings");
  return {
    id: panel.id,
    panelIndex: panel.panelIndex,
    sceneNumber: panel.sceneNumber,
    shotType: panel.shotType,
    cameraMove: panel.cameraMove,
    description: panel.description,
    locationName: panel.locationName,
    characters: parseStringList(valueString(panel.charactersJson)),
    props: parseStringList(valueString(panel.propsJson)),
    durationSeconds: panel.durationSeconds,
    subtitleText: panel.subtitleText,
    dialogueLedger: panel.voiceLines ?? [],
    speakingCharacter: panel.speakingCharacter,
    lipSyncText: panel.lipSyncText,
    voiceoverText: panel.voiceoverText,
    startState: parseJson(valueString(panel.startStateJson)),
    endState: parseJson(valueString(panel.endStateJson)),
    motionBeats: parseJson(valueString(panel.motionBeatsJson)),
    worldContext: world,
    vfxCues: parseJson(valueString(panel.vfxCuesJson)),
    sfxCues: parseJson(valueString(panel.sfxCuesJson)),
    actingNotes: parseJson(valueString(panel.actingNotesJson)),
    photographyRules: panel.photographyRules,
    sourceEvidence: parseJson(valueString(panel.sourceEvidenceJson)),
    hasSelectedKeyframe: Boolean(panel.imageAssetId),
    linkedToNextPanel: panel.linkedToNextPanel,
  };
}

function localizedMode(mode: string, locale: PromptLocale) {
  if (locale === "en") {
    if (mode === "first-last") return "first and last frame";
    if (mode === "reference") return "reference image";
    return "shot keyframe";
  }
  if (mode === "first-last") return "首尾帧";
  if (mode === "reference") return "参考图";
  return "镜头关键帧";
}

function valueString(value: unknown) {
  return typeof value === "string" ? value : null;
}

function parseStringList(value: string | null) {
  const parsed = parseJson(value);
  return Array.isArray(parsed)
    ? parsed.flatMap((item) =>
        typeof item === "string" && item.trim() ? [item.trim()] : [],
      )
    : [];
}

function parseJson(value: string | null) {
  try {
    return value ? (JSON.parse(value) as unknown) : null;
  } catch {
    return null;
  }
}

function parseDesignJson(value: string) {
  const start = value.indexOf("{");
  const end = value.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const parsed: unknown = JSON.parse(jsonrepair(value.slice(start, end + 1)));
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function stringList(value: unknown) {
  const values = Array.isArray(value)
    ? value
    : typeof value === "string"
      ? [value]
      : [];
  return values.flatMap((item) =>
    typeof item === "string"
      ? item
          .split(/\r?\n|；/u)
          .map((entry) =>
            entry.replace(/^\s*(?:[-*•]|\d+[.)、])\s*/u, "").trim(),
          )
          .filter(Boolean)
      : [],
  );
}

function textValue(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function stripMarkdownFence(value: string) {
  return value
    .replace(/^\s*```(?:json|text)?\s*/iu, "")
    .replace(/\s*```\s*$/u, "")
    .trim();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function parseApiKeys(value: string) {
  try {
    const parsed: unknown = JSON.parse(decryptSecret(value));
    return Array.isArray(parsed)
      ? parsed.flatMap((item) =>
          typeof item === "string" && item.trim() ? [item.trim()] : [],
        )
      : [];
  } catch {
    return [];
  }
}
