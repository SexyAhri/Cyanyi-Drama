import { shotBindingsCurrent } from "./shot-binding-check";
import { readBindings, readContext, withVisualCues } from "@/lib/production/visual-bindings";
import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { lockMissingAssetImage } from "./missing-asset-image";
import { soundPolicyAudioMode, soundPolicyInstructions } from "@/lib/production-configuration/contract";
import { resolveProductionRequestConfiguration, productionConfigurationFingerprint, assertPreviewConfiguration, mediaRequestPreviewFingerprint, assertPreviewRequest } from "@/lib/production-configuration/execution";
import type { ProductionConfigurationSnapshot } from "@/lib/production-configuration/contract";
import { resolveVideoProductionCapabilities, videoProductionIssues, normalizeVideoProductionParameters, type VideoProductionCapabilities } from "./video-production-capabilities";
import { resolveVideoVoiceReferences, shotVideoVoices, soundWithVideoMentions, videoVoiceLinesSelect, videoVoicePresetIds } from "./video-voice-references";
import { shotPromptMentions, videoPromptMentionMatches } from "./video-prompt-mentions";
import { characterReference } from "@/lib/assets/character-reference";

import { prisma } from "@/lib/server/prisma";
import { accessibleChannelWhere } from "@/lib/server/channel-access";
import { createMediaTask } from "./task-contract";
import { createDatabaseMediaTaskStore } from "./task-store";
import { enqueuePersistedMediaTask } from "./task-submit";
import { officialVideoModel } from "@/lib/providers/media/official/catalog";
import { frameIssue, videoParameters } from "@/lib/providers/media/official/parameters";
import { getAutoDlWorkflow } from "@/lib/providers/media/autodl-comfyui-workflows";
import { autoDlResolution } from "@/lib/providers/media/autodl-comfyui";
import { BillingError } from "@/lib/billing/service";
import { resolveStoredMediaUrl } from "@/lib/storage";
import {
  linkSourceAssets,
  listOwnedProjectMediaAssets,
} from "@/lib/assets/project-store";
import { isMediaChannelProtocol } from "@/lib/providers/media/registry";
import type { ChannelProtocol } from "@/lib/agent/provider-types";
import type { MediaReferenceImage, MediaReferenceAudio } from "@/lib/providers/media/types";
import { sanitizeMediaPrompt } from "@/lib/media/provider-prompt-safety";
import { getAssetEraPrompt, prepareAssetImagePrompt } from "@/lib/assets/generation-prompt";
import { getProjectArtStyleLabel } from "@/lib/projects/art-style";
import type { MediaGenerationDefaults } from "@/lib/settings/runtime-contract";
import {
  loadProjectAssetStoryWorldContext,
  type AssetStoryWorldContext,
} from "@/lib/assets/story-world";
import {
  parseAssetVisualProfile,
  type AssetVisualProfile,
} from "@/lib/assets/visual-profile";
import {
  planVideoSegments,
  resolveVideoModelLimits,
} from "@/lib/media/video-segment-plan";

export type ProjectAssetTarget = "character" | "location" | "prop";

type CreateProjectImageTaskInput = {
  userId: string;
  projectId: string;
  batchId?: string;
  channelId: string;
  model: string;
  targetType: ProjectAssetTarget;
  targetId: string;
  prompt: string;
  ratio?: string;
  resolution?: string;
  mediaDefaults?: MediaGenerationDefaults;
  useSelectedReference?: boolean;
  referenceAssetIds?: string[];
  targetAppearanceId?: string;
  missingOnly?: boolean;
  idempotencyKey?: string;
};

const maxAssetReferences = 9;

export function projectImageParameters(input: Pick<CreateProjectImageTaskInput, "ratio" | "resolution" | "mediaDefaults">) {
  return {
    ratio: input.ratio ?? input.mediaDefaults?.imageGenerationRatio ?? "1:1",
    resolution: input.resolution ?? input.mediaDefaults?.imageGenerationResolution ?? "1k",
    count: input.mediaDefaults?.imageGenerationCount ?? 1,
    n: input.mediaDefaults?.imageGenerationCount ?? 1,
    quality: input.mediaDefaults?.imageGenerationQuality ?? "high",
    format: "png",
  };
}

/** Build the same asset sheet for the asset editor and canvas, without creating a candidate. */
export async function prepareProjectImageRequest(
  input: CreateProjectImageTaskInput,
  canvasReferences?: MediaReferenceImage[],
) {
  if (canvasReferences && canvasReferences.length > maxAssetReferences)
    throw new ProjectAssetTaskError(`资产图片最多支持 ${maxAssetReferences} 张参考图，请减少引用`, 400);
  const assetTarget = await loadAssetTargetContext(input);
  const storyWorld = await loadProjectAssetStoryWorldContext({
    userId: input.userId,
    projectId: input.projectId,
    assetName: assetTarget.name,
    assetFacts: assetTarget.facts,
  });
  const artStyle = await loadProjectArtStyle(input.projectId);
  const explicitReferenceImages = canvasReferences ?? (input.referenceAssetIds?.length
    ? await findExplicitReferenceImages(input)
    : []);
  const selectedReferenceImages = input.useSelectedReference
    ? await findSelectedReferenceImages(input)
    : [];
  return {
    prompt: prepareAssetImagePrompt(input.prompt, artStyle, storyWorld.lock),
    parameters: projectImageParameters(input),
    referenceImages: [...explicitReferenceImages, ...selectedReferenceImages].slice(0, maxAssetReferences),
  };
}

export async function createProjectImageTask(
  input: CreateProjectImageTaskInput,
) {
  const channel = await prisma.channel.findFirst({
    where: accessibleChannelWhere(input.userId, input.channelId),
  });
  if (!channel || !isMediaChannelProtocol(channel.protocol)) {
    throw new ProjectAssetTaskError("图片生成需要有效且受支持的媒体渠道", 400);
  }

  const selectedModel = await prisma.providerModel.count({
    where: {
      channelId: input.channelId,
      modelId: input.model,
      selected: true,
      OR: [
        { modelType: "image" },
        { capabilitiesJson: { contains: '"image"' } },
      ],
    },
  });
  if (!selectedModel) {
    throw new ProjectAssetTaskError("模型未在该渠道中配置或未选中", 400);
  }
  const store = createDatabaseMediaTaskStore(input.userId);
  if (input.idempotencyKey) {
    const existing = await store.findByIdempotencyKey(input.idempotencyKey);
    if (existing?.targetId && existing.targetType)
      return {
        task: existing,
        entity: { id: existing.targetId, entityType: existing.targetType },
      };
  }
  const { prompt, parameters, referenceImages } = await prepareProjectImageRequest(input);
  const entity = input.missingOnly ? undefined : await createTargetEntity(input);
  const task = createMediaTask({
    id: `media_task_${randomUUID()}`,
    projectId: input.projectId,
    batchId: input.batchId,
    channelId: input.channelId,
    idempotencyKey: input.idempotencyKey,
    targetType: entity?.entityType,
    targetId: entity?.id,
    kind: "image",
    provider: channel.providerKey,
    protocol: channel.protocol,
    model: input.model,
    request: {
      prompt,
      ...parameters,
      ...(referenceImages.length ? { referenceImages } : {}),
    },
  });
  if (!entity) {
    const persisted = await store.create(task, async tx => {
      await lockMissingAssetImage(tx, input);
      return createTargetEntity(input, tx);
    });
    if (!persisted.targetId || !persisted.targetType) throw new ProjectAssetTaskError("目标资产不存在", 404);
    const queued = await enqueueProjectTask(input.userId, persisted);
    return { task: queued, entity: { id: persisted.targetId, entityType: persisted.targetType } };
  }
  await store.create(task);
  if (input.referenceAssetIds?.length)
    await linkSourceAssets({
      userId: input.userId,
      projectId: input.projectId,
      assetIds: input.referenceAssetIds,
      entityType: entity.entityType,
      entityId: entity.id,
      role: "reference_source",
      metadata: { taskId: task.id, model: input.model },
    });
  const queued = await enqueueProjectTask(input.userId, task);
  return { task: queued, entity };
}

export async function createStoryboardPanelImageTask(input: {
  previewConfigurationHash?: string;
  previewRequestHash?: string;
  idempotencyKey?: string;
  canvasNodeId?: string;
  userId: string;
  projectId: string;
  episodeId: string;
  panelId: string;
  batchId?: string;
  channelId: string;
  model: string;
  prompt?: string;
  ratio?: string;
  resolution?: string;
  mediaDefaults?: MediaGenerationDefaults;
  iteration?: GenerationIterationDiagnostics;
  canvasReferences?: MediaReferenceImage[];
}) {
  const channel = await prisma.channel.findFirst({
    where: accessibleChannelWhere(input.userId, input.channelId),
    select: { id: true, protocol: true, providerKey: true },
  });
  if (!channel || !isMediaChannelProtocol(channel.protocol)) {
    throw new ProjectAssetTaskError("图片生成需要有效且受支持的媒体渠道", 400);
  }
  const selectedModel = await prisma.providerModel.count({
    where: {
      channelId: input.channelId,
      modelId: input.model,
      selected: true,
      OR: [
        { modelType: "image" },
        { capabilitiesJson: { contains: '"image"' } },
      ],
    },
  });
  if (!selectedModel) {
    throw new ProjectAssetTaskError("模型未在该渠道中配置或未选中", 400);
  }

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
      description: true,
      imagePrompt: true,
      charactersJson: true,
      propsJson: true,
      locationName: true,
      startStateJson: true,
      endStateJson: true,
      motionBeatsJson: true,
      worldContextJson: true,
      vfxCuesJson: true,
      sfxCuesJson: true,
      sourceEvidenceJson: true,
      actingNotesJson: true,
      photographyRules: true,
      storyboard: {
        select: {
          status: true,
          episode: { select: { description: true, novelText: true } },
        },
      },
    },
  });
  if (!panel) throw new ProjectAssetTaskError("分镜格不存在", 404);
  if (!await shotBindingsCurrent(input, panel.worldContextJson))
    throw new ProjectAssetTaskError("关联资产已更名或替换，请先核对分镜资产。", 409);
  const prompt =
    input.prompt?.trim() ||
    panel.imagePrompt?.trim() ||
    panel.description?.trim();
  if (!prompt) throw new ProjectAssetTaskError("分镜格缺少图片提示词", 400);

  const automaticReferences = await findStoryboardReferenceImages({
    projectId: input.projectId,
    characters: parseStringArray(panel.charactersJson),
    props: parseStringArray(panel.propsJson),
    locationName: panel.locationName,
  });
  const referenceImages = [
    ...(input.canvasReferences ?? []),
    ...automaticReferences,
  ].filter(
    (reference, index, all) =>
      all.findIndex((item) => item.url === reference.url) === index,
  );
  const productionDesign = await loadStoryboardProductionDesign({
    userId: input.userId,
    projectId: input.projectId,
    characters: parseStringArray(panel.charactersJson),
    props: parseStringArray(panel.propsJson),
    locationName: panel.locationName,
  });
  const compiledPrompt = compileStoryboardProductionPrompt(
    prompt, panel, productionDesign, referenceImages.length > 0,
  );
  const productionConfiguration = await resolveProductionRequestConfiguration(input.userId, input);
  assertPreviewConfiguration(productionConfiguration, input.previewConfigurationHash);
  const task = createMediaTask({
    id: `media_task_${randomUUID()}`,
    projectId: input.projectId,
    episodeId: input.episodeId,
    batchId: input.batchId,
    idempotencyKey: input.idempotencyKey,
    channelId: input.channelId,
    targetType: "storyboard_panel",
    targetId: panel.id,
    kind: "image",
    provider: channel.providerKey,
    protocol: channel.protocol,
    model: input.model,
    request: {
      productionConfiguration,
      prompt: compiledPrompt,
      deferredSelection: true,
      ...(input.canvasNodeId ? {canvasNodeId:input.canvasNodeId,canvasDeferredSelection:true,canvasGenerationId:input.idempotencyKey} : {}),
      ...(input.iteration ? { generationIteration: input.iteration } : {}),
      ...storyboardImageParameters(input),
      ...(referenceImages.length ? { referenceImages } : {}),
    },
  });
  assertPreviewRequest(mediaRequestPreviewFingerprint([task]), input.previewRequestHash);
  const store = createDatabaseMediaTaskStore(input.userId);
  await store.create(task);
  const queued = await enqueueProjectTask(input.userId, task);
  return {
    task: queued,
    panel: { id: panel.id, referenceCount: referenceImages.length },
  };
}

export async function createStoryboardPanelVideoTask(input: {
  executionVersion?: number;
  regeneratedFromTaskId?: string;
  previewConfigurationHash?: string;
  previewRequestHash?: string;
  idempotencyKey?: string;
  canvasNodeId?: string;
  userId: string;
  projectId: string;
  episodeId: string;
  panelId: string;
  batchId?: string;
  channelId: string;
  model: string;
  prompt?: string;
  ratio?: string;
  resolution?: string;
  duration?: string;
  mediaDefaults?: MediaGenerationDefaults;
  mode?: "reference" | "first-last";
  lastFramePanelId?: string;
  iteration?: GenerationIterationDiagnostics;
  canvasReferences?: MediaReferenceImage[];
}) {
  const channel = await prisma.channel.findFirst({
    where: accessibleChannelWhere(input.userId, input.channelId),
    select: { id: true, protocol: true, providerKey: true },
  });
  if (!channel || !isMediaChannelProtocol(channel.protocol)) {
    throw new ProjectAssetTaskError("视频生成需要有效且受支持的媒体渠道", 400);
  }
  const selectedModel = await prisma.providerModel.findFirst({
    where: {
      channelId: input.channelId,
      modelId: input.model,
      selected: true,
      OR: [
        { modelType: "video" },
        { capabilitiesJson: { contains: '"video"' } },
      ],
    },
    select: { capabilitiesJson: true },
  });
  if (!selectedModel) {
    throw new ProjectAssetTaskError("视频模型未在该渠道中配置或未选中", 400);
  }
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
      linkedToNextPanel: true,
      worldContextJson: true,
      description: true,
      durationSeconds: true,
      charactersJson: true,
      propsJson: true,
      locationName: true,
      videoPrompt: true,
      firstLastFramePrompt: true,
      speakingCharacter: true,
      lipSyncText: true,
      voiceoverText: true,
      voiceLines: {
        orderBy: { lineIndex: "asc" },
        select: videoVoiceLinesSelect,
      },
      imageAsset: {
        select: { id: true, url: true, storageKey: true, mimeType: true },
      },
      storyboard: {
        select: { status: true },
      },
    },
  });
  if (!panel) throw new ProjectAssetTaskError("分镜格不存在", 404);
  if (!await shotBindingsCurrent(input, panel.worldContextJson))
    throw new ProjectAssetTaskError("关联资产已更名或替换，请先核对分镜资产。", 409);
  const publishedConfiguration = await resolveProductionRequestConfiguration(input.userId, input);
  const rawBasePrompt =
    input.prompt?.trim() ||
    (input.mode === "first-last"
      ? panel.firstLastFramePrompt?.trim() || panel.videoPrompt?.trim()
      : panel.videoPrompt?.trim()) ||
    panel.description?.trim();
  if (!rawBasePrompt)
    throw new ProjectAssetTaskError("分镜格缺少视频提示词", 400);
  const activeTaskCount = await prisma.mediaTask.count({
    where: {
      userId: input.userId,
      targetType: "storyboard_panel",
      targetId: panel.id,
      kind: "video",
      status: { in: ["queued", "running"] },
    },
  });
  if (activeTaskCount)
    throw new ProjectAssetTaskError("该场次已有视频片段正在生成", 409);
  const limits = resolveVideoModelLimits({
    resolution: input.resolution ?? input.mediaDefaults?.videoGenerationResolution ?? "1080p",
    model: input.model,
    protocol: channel.protocol,
    capabilities: parseStoredJsonValue(selectedModel.capabilitiesJson, {}),
  });
  const productionCapabilities = resolveVideoProductionCapabilities({ model: input.model, protocol: channel.protocol,
    resolution: input.resolution ?? input.mediaDefaults?.videoGenerationResolution ?? "1080p",
    capabilities: parseStoredJsonValue(selectedModel.capabilitiesJson, {}) });
  const sound = soundWithVideoMentions(publishedConfiguration.sound,
    shotVideoVoices(input, publishedConfiguration.sound, panel.voiceLines), rawBasePrompt,
    productionCapabilities.referenceAudio && input.mode !== "first-last");
  const productionConfiguration = { ...publishedConfiguration, sound };
  assertPreviewConfiguration(productionConfiguration, input.previewConfigurationHash);
  const blockers = videoProductionIssues(productionCapabilities, productionConfiguration.sound).filter(issue => issue.blocking);
  if (blockers.length) throw new ProjectAssetTaskError(blockers.map(issue => issue.message).join("；"), 400);
  const referenceAudios = await resolveVideoVoiceReferences(input.userId, sound, productionCapabilities, input.projectId);
  if (input.mode === "first-last" && limits.maxReferenceImages < 2)
    throw new ProjectAssetTaskError(
      "当前视频模型不支持同时提交首帧和尾帧",
      400,
    );
  const durationSeconds =
    parseDurationSeconds(input.duration) ??
    panel.durationSeconds ??
    parseDurationSeconds(input.mediaDefaults?.videoGenerationDuration) ??
    5;
  const segments = withVisualCues(planVideoSegments({
    action: panel.description,
    durationSeconds,
    maxDurationSeconds: limits.maxDurationSeconds,
    minDurationSeconds: productionCapabilities.minDurationSeconds,
    durationOptions: productionCapabilities.durationOptions,
    prompt: rawBasePrompt,
    audio: { ...panel, soundPolicy: productionConfiguration.sound },
  }), panel.worldContextJson);
  if (input.mode === "first-last" && segments.length > 1)
    throw new ProjectAssetTaskError(
      `当前场次需拆为 ${segments.length} 段，首尾帧模式缺少中间衔接帧，请改用参考图模式`,
      400,
    );
  const referenceImages: Array<{
    assetId?: string;
    url: string;
    storageKey?: string;
    mimeType?: string;
    role?: "reference_image" | "first_frame" | "last_frame";
  }> = [];
  if (input.mode === "first-last") {
    const explicitFirst = input.canvasReferences?.find(
      (item) => item.role === "first_frame",
    );
    const explicitLast = input.canvasReferences?.find(
      (item) => item.role === "last_frame",
    );
    const firstFrameUrl =
      explicitFirst?.url ?? (await mediaAssetUrl(panel.imageAsset));
    const lastFrame = await findLastFramePanel({
      userId: input.userId,
      projectId: input.projectId,
      episodeId: input.episodeId,
      storyboardId: panel.storyboardId,
      panelIndex: panel.panelIndex,
      linkedToNextPanel: panel.linkedToNextPanel,
      lastFramePanelId: input.lastFramePanelId,
    });
    const lastFrameUrl =
      explicitLast?.url ?? (await mediaAssetUrl(lastFrame?.imageAsset));
    if (!firstFrameUrl || !lastFrameUrl)
      throw new ProjectAssetTaskError("首尾帧模式需要首帧和尾帧图片", 400);
    referenceImages.push(
      {
        assetId: explicitFirst ? explicitFirst.assetId : panel.imageAsset?.id,
        url: firstFrameUrl,
        storageKey: (explicitFirst ? explicitFirst.storageKey : panel.imageAsset?.storageKey) ?? undefined,
        mimeType:
          (explicitFirst ? explicitFirst.mimeType : panel.imageAsset?.mimeType) ?? undefined,
        role: "first_frame",
      },
      {
        assetId: explicitLast ? explicitLast.assetId : lastFrame?.imageAsset?.id,
        url: lastFrameUrl,
        storageKey: (explicitLast ? explicitLast.storageKey : lastFrame?.imageAsset?.storageKey) ?? undefined,
        mimeType: (explicitLast ? explicitLast.mimeType : lastFrame?.imageAsset?.mimeType) ?? undefined,
        role: "last_frame",
      },
    );
  } else {
    const explicitFirst = input.canvasReferences?.find(
      (item) => item.role === "first_frame",
    );
    const panelImageUrl =
      explicitFirst?.url ?? (await mediaAssetUrl(panel.imageAsset));
    if (panelImageUrl)
      referenceImages.push({
        assetId: explicitFirst ? explicitFirst.assetId : panel.imageAsset?.id,
        url: panelImageUrl,
        storageKey: (explicitFirst ? explicitFirst.storageKey : panel.imageAsset?.storageKey) ?? undefined,
        mimeType:
          (explicitFirst ? explicitFirst.mimeType : panel.imageAsset?.mimeType) ?? undefined,
        role: "first_frame",
      });
  }
  for (const reference of input.canvasReferences ?? []) {
    if (
      !referenceImages.some(
        (item) => item.url === reference.url && item.role === reference.role,
      )
    )
      referenceImages.push(reference);
  }
  if (
    input.canvasReferences?.length &&
    referenceImages.length > limits.maxReferenceImages
  )
    throw new ProjectAssetTaskError(
      `当前模型最多支持 ${limits.maxReferenceImages} 张参考图片，请减少连线或选择其他模型`,
      400,
    );
  const selectedReferences = referenceImages.slice(
    0,
    limits.maxReferenceImages,
  );
  const mentionImages = await addVideoMentionImages({ ...input, protocol: channel.protocol, panel,
    prompt: rawBasePrompt, references: selectedReferences, limit: limits.maxReferenceImages });
  const frameIssue = requiredVideoFrameIssue(channel.protocol, input.model, input.mode, selectedReferences.length);
  if (frameIssue) throw new ProjectAssetTaskError(frameIssue.message, 400);
  const generationId = input.idempotencyKey ?? randomUUID();
  const tasks = segments.map((segment) => {
    const parameters = normalizeVideoProductionParameters({ model: input.model, protocol: channel.protocol as ChannelProtocol, capabilities: productionCapabilities, ratio: input.ratio ?? input.mediaDefaults?.videoGenerationRatio ?? "16:9", resolution: input.resolution ?? input.mediaDefaults?.videoGenerationResolution ?? "1080p", durationSeconds: segment.durationSeconds, mode: input.mode, referenceAudioCount: referenceAudios.length });
    const segmentId = storyboardVideoSegmentId(panel.id, segment.index);
    return createMediaTask({
      id: `media_task_${randomUUID()}`,
      idempotencyKey: input.idempotencyKey ? `${input.idempotencyKey}:segment:${segment.index}` : undefined,
      projectId: input.projectId,
      episodeId: input.episodeId,
      batchId: input.batchId,
      channelId: input.channelId,
      targetType: "storyboard_panel",
      targetId: panel.id,
      kind: "video",
      provider: channel.providerKey,
      protocol: channel.protocol as ChannelProtocol,
      model: input.model,
      request: {
        prompt: resolveVideoMentions(segment.prompt, panel, mentionImages, productionConfiguration.sound, referenceAudios.length),
        deferredSelection: true,
        generationId,
        ...(input.executionVersion ? { executionVersion: input.executionVersion, regeneratedFromTaskId: input.regeneratedFromTaskId } : {}),
        ...(input.canvasNodeId ? {canvasNodeId:input.canvasNodeId,canvasDeferredSelection:true,canvasGenerationId:input.idempotencyKey} : {}),
        ...(input.iteration ? { generationIteration: input.iteration } : {}),
        ratio: parameters.ratio,
        resolution: parameters.resolution,
        duration: parameters.duration,
        format: "mp4",
        audioMode: soundPolicyAudioMode(productionConfiguration.sound),
        productionConfiguration,
        productionCapabilities,
        ...(referenceAudios.length ? { referenceAudios } : {}),
        videoMode: input.mode ?? "reference",
        videoSegmentId: segmentId,
        videoSegmentIndex: segment.index,
        videoSegmentCount: segments.length,
        videoSegmentStartSeconds: segment.startSeconds,
        videoSegmentEndSeconds: segment.endSeconds,
        ...(selectedReferences.length
          ? { referenceImages: selectedReferences }
          : {}),
      },
    });
  });
  const store = createDatabaseMediaTaskStore(input.userId);
  assertPreviewRequest(mediaRequestPreviewFingerprint(tasks), input.previewRequestHash);
  for (const task of tasks) await store.create(task);
  const queued = [];
  for (const task of tasks)
    queued.push(await enqueueProjectTask(input.userId, task));
  return {
    task: queued[0],
    tasks: queued,
    panel: {
      id: panel.id,
      referenceCount: selectedReferences.length,
      referenceAudioCount: referenceAudios.length,
      segmentCount: segments.length,
      segments: segments.map((segment) => ({
        index: segment.index,
        startSeconds: segment.startSeconds,
        endSeconds: segment.endSeconds,
        durationSeconds: segment.durationSeconds,
      })),
    },
  };
}

function requiredVideoFrameIssue(
  protocol: string | undefined,
  model: string | undefined,
  mode: string | undefined,
  referenceCount: number,
) {
  if (!model) return;
  const definition = officialVideoModel(protocol, model);
  if (definition) {
    const message = frameIssue(definition, referenceCount, mode === "first-last");
    if (message) {
      const code = definition.minImages === 2 && referenceCount < 2 ? "first_last_required"
        : definition.minImages && !referenceCount ? "missing_reference_frame" : "invalid_video_frames";
      return { blocking: true, code, message };
    }
    return;
  }
  if (protocol !== "autodl-comfyui") return;
  const workflow = getAutoDlWorkflow(model);
  if (workflow?.kind === "first-last-video" && mode !== "first-last")
    return { blocking: true, code: "first_last_required", message: "该模型要求首尾帧，请关联下一镜并选用两张图片，或改用文生视频模型" };
  if (workflow?.kind === "reference-video" && !referenceCount)
    return { blocking: true, code: "missing_reference_frame", message: "该模型要求参考图，请选用一张图片或改用文生视频模型" };
}

export type StoryboardPromptPreview = {
  references?: MediaReferenceImage[];
  capabilities?: VideoProductionCapabilities;
  productionConfiguration?: ProductionConfigurationSnapshot;
  voiceReferences?: string[];
  configurationHash?: string;
  requestHash?: string;
  parameters?: Record<string, unknown>;
  basePrompt: string;
  compiledPrompt: string;
  finalPrompt: string;
  issues: Array<{
    blocking: boolean;
    code: string;
    message: string;
  }>;
  kind: "image" | "video";
  submissionMode: "compiled" | "verbatim" | "segmented";
  referenceCount: number;
  maxDurationSeconds?: number;
  segments?: Array<{
    action: string;
    durationSeconds: number;
    endSeconds: number;
    index: number;
    prompt: string;
    startSeconds: number;
  }>;
  safetyRewrites: ReturnType<typeof sanitizeMediaPrompt>["changes"];
  sources: Array<{
    key: string;
    label: string;
    value: string;
  }>;
};

export async function previewStoryboardPanelPrompt(input: {
  canvasReferences?: MediaReferenceImage[];
  userId: string;
  projectId: string;
  episodeId: string;
  panelId: string;
  kind: "image" | "video";
  prompt?: string;
  mode?: "reference" | "first-last";
  lastFramePanelId?: string;
  ratio?: string;
  resolution?: string;
  duration?: string;
  channelId?: string;
  model?: string;
  mediaDefaults?: MediaGenerationDefaults;
}): Promise<StoryboardPromptPreview> {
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
      linkedToNextPanel: true,
      description: true,
      durationSeconds: true,
      imagePrompt: true,
      videoPrompt: true,
      firstLastFramePrompt: true,
      speakingCharacter: true,
      lipSyncText: true,
      voiceoverText: true,
      voiceLines: {
        orderBy: { lineIndex: "asc" },
        select: videoVoiceLinesSelect,
      },
      actingNotesJson: true,
      photographyRules: true,
      startStateJson: true,
      endStateJson: true,
      motionBeatsJson: true,
      worldContextJson: true,
      vfxCuesJson: true,
      sfxCuesJson: true,
      sourceEvidenceJson: true,
      charactersJson: true,
      propsJson: true,
      locationName: true,
      imageAsset: {
        select: { id: true, url: true, storageKey: true, mimeType: true },
      },
      storyboard: {
        select: {
          episode: { select: { description: true, novelText: true } },
        },
      },
    },
  });
  if (!panel) throw new ProjectAssetTaskError("分镜格不存在", 404);
  if (!await shotBindingsCurrent(input, panel.worldContextJson))
    throw new ProjectAssetTaskError("关联资产已更名或替换，请先核对分镜资产。", 409);

  const characters = parseStringArray(panel.charactersJson);
  const props = parseStringArray(panel.propsJson);
  const rawBasePrompt =
    input.prompt?.trim() ||
    (input.kind === "image"
      ? panel.imagePrompt?.trim()
      : input.mode === "first-last"
        ? panel.firstLastFramePrompt?.trim() || panel.videoPrompt?.trim()
        : panel.videoPrompt?.trim()) ||
    panel.description?.trim() ||
    "";
  const basePrompt = rawBasePrompt;
  const issues: StoryboardPromptPreview["issues"] = [];
  if (!basePrompt)
    issues.push({
      blocking: true,
      code: "missing_prompt",
      message: input.kind === "image" ? "缺少图片提示词" : "缺少视频提示词",
    });

  if (input.kind === "video") {
    const productionConfiguration = await resolveProductionRequestConfiguration(input.userId, input);
    const voices = shotVideoVoices(input, productionConfiguration.sound, panel.voiceLines);
    const audioMode = soundPolicyAudioMode(productionConfiguration.sound);
    let limits = { maxDurationSeconds: 10, maxReferenceImages: 1 };
    let outputResolution = input.resolution ?? input.mediaDefaults?.videoGenerationResolution ?? "1080p";
    let productionCapabilities: VideoProductionCapabilities | undefined;
    let referenceAudioCount = 0;
    let previewAudios: MediaReferenceAudio[] = [];
    let videoProtocol: ChannelProtocol | undefined;
    if (input.channelId && input.model) {
      const channel = await prisma.channel.findFirst({
        where: accessibleChannelWhere(input.userId, input.channelId),
        select: {
          protocol: true,
          models: {
            where: { modelId: input.model, selected: true },
            select: { capabilitiesJson: true },
            take: 1,
          },
        },
      });
      if (channel && isMediaChannelProtocol(channel.protocol))
        limits = resolveVideoModelLimits({
          resolution: outputResolution,
          model: input.model,
          protocol: channel.protocol,
          capabilities: parseStoredJsonValue(
            channel.models?.[0]?.capabilitiesJson,
            {},
          ),
        });
      if (channel && isMediaChannelProtocol(channel.protocol)) {
        videoProtocol = channel.protocol;
        productionCapabilities = resolveVideoProductionCapabilities({ model: input.model, protocol: channel.protocol,
          resolution: outputResolution, capabilities: parseStoredJsonValue(channel.models?.[0]?.capabilitiesJson, {}) });
        productionConfiguration.sound = soundWithVideoMentions(productionConfiguration.sound, voices, basePrompt ?? "",
          productionCapabilities.referenceAudio && input.mode !== "first-last");
        issues.push(...videoProductionIssues(productionCapabilities, productionConfiguration.sound));
        try { previewAudios = await resolveVideoVoiceReferences(input.userId, productionConfiguration.sound, productionCapabilities, input.projectId); referenceAudioCount = previewAudios.length; }
        catch (error) { issues.push({ blocking: true, code: "voice_reference_unavailable", message: error instanceof Error ? error.message : "参考音频不可用" }); }
      }
      if (channel?.protocol === "autodl-comfyui") {
        const workflow = getAutoDlWorkflow(input.model);
        if (workflow) outputResolution = autoDlResolution(workflow, input.ratio ?? input.mediaDefaults?.videoGenerationRatio ?? "16:9", outputResolution);
      } else if (/^agnes-video-/i.test(input.model)) outputResolution = "720P";
    }
    const durationSeconds =
      parseDurationSeconds(input.duration) ??
      panel.durationSeconds ??
      parseDurationSeconds(input.mediaDefaults?.videoGenerationDuration) ??
      5;
    const segments = withVisualCues(planVideoSegments({
      action: panel.description,
      durationSeconds,
      maxDurationSeconds: limits.maxDurationSeconds,
      minDurationSeconds: productionCapabilities?.minDurationSeconds,
      durationOptions: productionCapabilities?.durationOptions,
      prompt: basePrompt,
      audio: basePrompt ? { ...panel, soundPolicy: productionConfiguration.sound } : undefined,
    }), panel.worldContextJson);
    let actualDurations = segments.map(segment => `${segment.durationSeconds}s`);
    if (productionCapabilities && videoProtocol && input.model) {
      try {
        const normalized = segments.map(segment => normalizeVideoProductionParameters({ model: input.model!, protocol: videoProtocol!, capabilities: productionCapabilities!, ratio: input.ratio ?? input.mediaDefaults?.videoGenerationRatio ?? "16:9", resolution: outputResolution, durationSeconds: segment.durationSeconds, mode: input.mode, referenceAudioCount }));
        actualDurations = normalized.map(item => item.duration);
        outputResolution = normalized[0].resolution;
        if (normalized.reduce((sum, item) => sum + item.durationSeconds, 0) !== Math.round(durationSeconds)) {
          const options = productionCapabilities.durationOptions;
          const supported = options ? "模型可选 " + options.join("、") + " 秒" : "模型最短 " + productionCapabilities.minDurationSeconds + " 秒";
          issues.push({ blocking: false, code: "model_minimum_duration", message: supported + "，实际请求 " + actualDurations.join(" + ") });
        }
      } catch (error) { issues.push({ blocking: true, code: "unsupported_parameters", message: error instanceof Error ? error.message : "模型参数不支持" }); }
    }
    if (input.mode === "first-last" && segments.length > 1)
      issues.push({
        blocking: true,
        code: "segmented_first_last_unsupported",
        message: `当前场次需拆为 ${segments.length} 段，首尾帧模式缺少中间衔接帧，请改用参考图模式`,
      });
    if (input.mode === "first-last" && limits.maxReferenceImages < 2)
      issues.push({
        blocking: true,
        code: "first_last_model_unsupported",
        message: "当前视频模型不支持同时提交首帧和尾帧",
      });
    let referenceCount = 0;
    const previewReferences: MediaReferenceImage[] = [];
    const sources: StoryboardPromptPreview["sources"] = [
      {
        key: "submission_mode",
        label: "提交方式",
        value:
          segments.length === 1
            ? "完整视频提示词与镜头声音一起提交"
            : "按模型上限分段，每段只提交对应的动作和台词",
      },
      {
        key: "shot_prompt",
        label: "视频提示词",
        value: basePrompt ? `${basePrompt.length} 个字符` : "未填写",
      },
    ];
    const synced = readBindings(readContext(panel.worldContextJson)).links.filter(item => item.cue);
    if (synced.length) sources.push({ key: "visual_profiles", label: "已同步外观提示", value: synced.map(item => item.name).join("、") });
    if (input.mode === "first-last") {
      const firstFrameUrl = input.canvasReferences?.find(ref => ref.role === "first_frame")?.url ?? await mediaAssetUrl(panel.imageAsset);
      const lastFrame = await findLastFramePanel({
        userId: input.userId,
        projectId: input.projectId,
        episodeId: input.episodeId,
        storyboardId: panel.storyboardId,
        panelIndex: panel.panelIndex,
        linkedToNextPanel: panel.linkedToNextPanel,
        lastFramePanelId: input.lastFramePanelId,
      });
      const lastFrameUrl = input.canvasReferences?.find(ref => ref.role === "last_frame")?.url ?? await mediaAssetUrl(lastFrame?.imageAsset);
      const firstExplicit = input.canvasReferences?.find(ref => ref.role === "first_frame");
      const lastExplicit = input.canvasReferences?.find(ref => ref.role === "last_frame");
      if (firstFrameUrl) previewReferences.push({ assetId: firstExplicit ? firstExplicit.assetId : panel.imageAsset?.id, url: firstFrameUrl, storageKey: (firstExplicit ? firstExplicit.storageKey : panel.imageAsset?.storageKey) ?? undefined, mimeType: (firstExplicit ? firstExplicit.mimeType : panel.imageAsset?.mimeType) ?? undefined, role: "first_frame" });
      if (lastFrameUrl) previewReferences.push({ assetId: lastExplicit ? lastExplicit.assetId : lastFrame?.imageAsset?.id, url: lastFrameUrl, storageKey: (lastExplicit ? lastExplicit.storageKey : lastFrame?.imageAsset?.storageKey) ?? undefined, mimeType: (lastExplicit ? lastExplicit.mimeType : lastFrame?.imageAsset?.mimeType) ?? undefined, role: "last_frame" });
      if (!firstFrameUrl || !lastFrameUrl)
        issues.push({
          blocking: true,
          code: "missing_first_last_frame",
          message: "首尾帧模式需要当前镜头首帧和已关联的下一镜头图片",
        });
      referenceCount =
        Number(Boolean(firstFrameUrl)) + Number(Boolean(lastFrameUrl));
      sources.push({
        key: "frame_mode",
        label: "画面参考",
        value: `${referenceCount}/2 张首尾帧（按首帧、尾帧顺序）`,
      });
    } else {
      const firstFrameUrl = input.canvasReferences?.find(ref => ref.role === "first_frame")?.url ?? await mediaAssetUrl(panel.imageAsset);
      const firstExplicit = input.canvasReferences?.find(ref => ref.role === "first_frame");
      if (firstFrameUrl) previewReferences.push({ assetId: firstExplicit ? firstExplicit.assetId : panel.imageAsset?.id, url: firstFrameUrl, storageKey: (firstExplicit ? firstExplicit.storageKey : panel.imageAsset?.storageKey) ?? undefined, mimeType: (firstExplicit ? firstExplicit.mimeType : panel.imageAsset?.mimeType) ?? undefined, role: "first_frame" });
      referenceCount = firstFrameUrl && limits.maxReferenceImages > 0 ? 1 : 0;
      sources.push({
        key: "frame_mode",
        label: "画面参考",
        value: referenceCount
          ? `${referenceCount} 张分镜首帧（角色 / 场景 / 道具设定已用于生成该首帧）`
          : requiredVideoFrameIssue(videoProtocol, input.model, input.mode, referenceCount)
            ? "待选择参考图"
            : "文生视频",
      });
    }
    if (input.canvasReferences?.length) {
      for (const ref of input.canvasReferences) if (!previewReferences.some(item => item.url === ref.url && item.role === ref.role)) previewReferences.push(ref);
      const references = [...input.canvasReferences];
      const defaultFirst = await mediaAssetUrl(panel.imageAsset);
      if (defaultFirst && !references.some(ref => ref.role === "first_frame"))
        references.push({ url: defaultFirst, role: "first_frame" });
      referenceCount = references.filter((ref, index) => references.findIndex(other => other.url === ref.url && other.role === ref.role) === index).length;
      if (referenceCount > limits.maxReferenceImages) issues.push({blocking:true,code:"canvas_reference_limit",message:`当前模型最多支持 ${limits.maxReferenceImages} 张图片，实际使用 ${referenceCount} 张`});
      sources.push({key:"canvas_references",label:"画布引用",value:`${referenceCount} 张图片（包含镜头默认首帧）`});
    }
    const references = previewReferences.slice(0, limits.maxReferenceImages);
    const mentionImages = await addVideoMentionImages({ ...input, protocol: videoProtocol, panel,
      prompt: basePrompt ?? "", references, limit: limits.maxReferenceImages });
    referenceCount = references.length;
    const compiledSegments = segments.map(segment => ({ ...segment,
      prompt: resolveVideoMentions(segment.prompt, panel, mentionImages, productionConfiguration.sound, referenceAudioCount),
    }));
    const compiledPrompt = compiledSegments.map(segment => segment.prompt).join("\n\n");
    const frameIssue = requiredVideoFrameIssue(videoProtocol, input.model, input.mode, referenceCount);
    if (frameIssue) issues.push(frameIssue);
    if (input.model && videoProtocol && officialVideoModel(videoProtocol, input.model) && !issues.some(issue => issue.blocking)) {
      try {
        for (const duration of actualDurations) videoParameters(videoProtocol, input.model, {
          duration, audioMode, resolution: outputResolution, videoMode: input.mode,
          ratio: input.ratio ?? input.mediaDefaults?.videoGenerationRatio ?? "16:9",
          referenceImages: references,
        });
      } catch (error) {
        issues.push({ blocking: true, code: "invalid_video_parameters",
          message: error instanceof Error ? error.message : "请检查视频规格和参考图" });
      }
    }
    sources.push(
      {
        key: "segments",
        label: "生成拆分",
        value: `${segments.length} 段 · ${segments.map((segment) => `${segment.durationSeconds} 秒`).join(" + ")}（模型单次上限 ${limits.maxDurationSeconds} 秒）`,
      },
      {
        key: "output",
        label: "输出规格",
        value: `${input.ratio ?? input.mediaDefaults?.videoGenerationRatio ?? "16:9"} · ${outputResolution}`,
      },
      {
        key: "audio_mode",
        label: "模型音频",
        value: `${audioMode} · ${soundPolicyInstructions(productionConfiguration.sound)}`,
      },
    );
    // The worker applies the provider rewrite after reading the frozen request.
    // Show that exact text while hashing the unmodified task payload below.
    const outbound = compiledSegments.map(segment => sanitizeMediaPrompt(segment.prompt));
    const safetyRewrites = outbound.flatMap(item => item.changes);
    if (safetyRewrites.length) sources.push({
      key: "safety_rewrite", label: "安全改写", value: `${safetyRewrites.length} 处敏感描述已替换`,
    });
    return {
      basePrompt,
      compiledPrompt,
      finalPrompt: outbound.map(item => item.prompt).join("\n\n"),
      issues,
      kind: "video",
      productionConfiguration,
      voiceReferences: voices.map(({ speaker }) => speaker),
      capabilities: productionCapabilities,
      configurationHash: productionConfigurationFingerprint(productionConfiguration),
      requestHash: input.model ? mediaRequestPreviewFingerprint(compiledSegments.map((segment, index) => ({ model: input.model!, channelId: input.channelId, request: { prompt: segment.prompt, productionConfiguration, ratio: input.ratio ?? input.mediaDefaults?.videoGenerationRatio ?? "16:9", resolution: outputResolution, duration: actualDurations[index], videoMode: input.mode ?? "reference", audioMode, format: "mp4", referenceImages: references, referenceAudios: previewAudios } }))) : undefined,
      references,
      parameters: {
        channelId: input.channelId, model: input.model,
        ratio: input.ratio ?? input.mediaDefaults?.videoGenerationRatio ?? "16:9",
        resolution: outputResolution, audioMode, referenceAudioCount,
        audioControl: productionCapabilities?.audioControl,
        durations: actualDurations,
        videoMode: input.mode ?? "reference", format: "mp4",
      },
      submissionMode: segments.length === 1 ? "compiled" : "segmented",
      referenceCount,
      maxDurationSeconds: limits.maxDurationSeconds,
      segments: segments.map((segment, index) => ({ ...segment, prompt: outbound[index].prompt })),
      safetyRewrites,
      sources,
    };
  }

  const supportingReferences = await findStoryboardReferenceImages({
    projectId: input.projectId,
    characters,
    props,
    locationName: panel.locationName,
  });
  const productionDesign = await loadStoryboardProductionDesign({
    userId: input.userId,
    projectId: input.projectId,
    characters,
    props,
    locationName: panel.locationName,
  });
  const references = [...(input.canvasReferences ?? []), ...supportingReferences].filter((ref,index,all)=>all.findIndex(other=>other.url===ref.url)===index);
  const referenceCount = references.length;
  const sources: StoryboardPromptPreview["sources"] = [
    {
      key: "art_style",
      label: "项目画风",
      value: getProjectArtStyleLabel(productionDesign.artStyle, "zh"),
    },
    {
      key: "story_world",
      label: "故事时代",
      value: getAssetEraPrompt(productionDesign.storyWorld.lock) || "不限",
    },
    {
      key: "visual_profiles",
      label: "视觉档案",
      value: `${productionDesign.visualProfiles.length} 个已确认角色 / 场景 / 道具设定`,
    },
    {
      key: "shot_prompt",
      label: "镜头提示",
      value: basePrompt || "未填写",
    },
    {
      key: "asset_references",
      label: "资产参考",
      value: `${supportingReferences.length} 张角色 / 场景 / 道具参考图`,
    },
  ];

  const compiledPrompt = compileStoryboardProductionPrompt(
    basePrompt, panel, productionDesign, referenceCount > 0,
  );
  const sanitized = sanitizeMediaPrompt(compiledPrompt);
  const productionConfiguration = await resolveProductionRequestConfiguration(input.userId, input);
  const parameters = storyboardImageParameters(input);
  if (sanitized.changes.length)
    sources.push({
      key: "safety_rewrite",
      label: "安全改写",
      value: `${sanitized.changes.length} 处敏感描述已替换`,
    });
  return {
    basePrompt,
    compiledPrompt,
    finalPrompt: sanitized.prompt,
    issues,
    kind: "image",
    productionConfiguration,
    configurationHash: productionConfigurationFingerprint(productionConfiguration),
    requestHash: input.model ? mediaRequestPreviewFingerprint([{ model: input.model, channelId: input.channelId, request: { productionConfiguration, prompt: compiledPrompt, ...parameters, referenceImages: references } }]) : undefined,
    parameters: { ...parameters, model: input.model, channelId: input.channelId },
    references,
    submissionMode: "compiled",
    referenceCount,
    safetyRewrites: sanitized.changes,
    sources,
  };
}

function storyboardImageParameters(input: { ratio?: string; resolution?: string; mediaDefaults?: MediaGenerationDefaults }) {
  return projectImageParameters({
    ...input,
    ratio: input.ratio ?? input.mediaDefaults?.videoGenerationRatio ?? input.mediaDefaults?.imageGenerationRatio ?? "16:9",
  });
}

function parseDurationSeconds(value?: string) {
  if (!value) return undefined;
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

function storyboardVideoSegmentId(panelId: string, segmentIndex: number) {
  return `${panelId}_video_segment_${segmentIndex}`;
}

async function findLastFramePanel(input: {
  userId: string;
  projectId: string;
  episodeId: string;
  storyboardId: string;
  panelIndex: number;
  linkedToNextPanel: boolean;
  lastFramePanelId?: string;
}) {
  if (!input.lastFramePanelId && !input.linkedToNextPanel) return null;
  return prisma.storyboardPanel.findFirst({
    where: {
      storyboardId: input.storyboardId,
      ...(input.lastFramePanelId
        ? { id: input.lastFramePanelId }
        : { panelIndex: { gt: input.panelIndex } }),
      storyboard: {
        projectId: input.projectId,
        episodeId: input.episodeId,
        project: { userId: input.userId },
      },
    },
    orderBy: { panelIndex: "asc" },
    select: {
      imageAsset: {
        select: { id: true, url: true, storageKey: true, mimeType: true },
      },
    },
  });
}

async function mediaAssetUrl(
  asset: { url: string | null; storageKey: string | null } | null | undefined,
) {
  if (asset?.storageKey) return resolveStoredMediaUrl(asset.storageKey);
  return asset?.url ?? null;
}

async function loadProjectArtStyle(projectId: string) {
  const config = await prisma.projectConfig.findUnique({
    where: { projectId },
    select: { artStyle: true },
  });
  return config?.artStyle ?? "american-comic";
}

type StoryboardProductionDesign = {
  artStyle: string;
  storyWorld: AssetStoryWorldContext;
  visualProfiles: Array<{
    kind: "角色" | "场景" | "道具";
    name: string;
    profile: AssetVisualProfile;
  }>;
};

async function loadStoryboardProductionDesign(input: {
  userId: string;
  projectId: string;
  characters: string[];
  props: string[];
  locationName: string | null;
}): Promise<StoryboardProductionDesign> {
  const [artStyle, storyWorld, visualProfiles] = await Promise.all([
    loadProjectArtStyle(input.projectId),
    loadProjectAssetStoryWorldContext({
      userId: input.userId,
      projectId: input.projectId,
      assetName:
        input.locationName ?? input.characters[0] ?? input.props[0] ?? "",
      assetFacts: {
        characters: input.characters,
        location: input.locationName,
        props: input.props,
      },
    }),
    loadStoryboardVisualProfiles(input),
  ]);
  return {
    artStyle,
    storyWorld,
    visualProfiles,
  };
}

async function loadStoryboardVisualProfiles(input: {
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
  return [
    ...characters.map((item) => ({ kind: "角色" as const, ...item })),
    ...(location ? [{ kind: "场景" as const, ...location }] : []),
    ...props.map((item) => ({ kind: "道具" as const, ...item })),
  ].flatMap((item) => {
    const profile = parseAssetVisualProfile(
      parseStoredProfile(item.visualProfileJson),
    );
    return profile ? [{ kind: item.kind, name: item.name, profile }] : [];
  });
}

function compileStoryboardProductionPrompt(
  prompt: string,
  panel: StoryboardEventBlueprintPanel & {
    storyboard: { episode: { description?: string | null; novelText?: string | null } };
  },
  productionDesign: StoryboardProductionDesign,
  hasReferences: boolean,
) {
  const frame = compileStoryboardEventBlueprint(prompt, panel, panel.storyboard.episode, hasReferences);
  const links = readBindings(readContext(panel.worldContextJson)).links;
  const kinds = { 角色: "character", 场景: "location", 道具: "prop" };
  const productionPrompt = [
    frame,
    ...productionDesign.visualProfiles.map(item => {
      const cue = links.find(link => link.kind === kinds[item.kind] && link.name === item.name)?.cue;
      return cue ? (frame.includes(cue) ? "" : cue) : compileStoryboardImageVisualProfile(item, frame);
    }),
  ].filter(Boolean).join("\n");
  return prepareAssetImagePrompt(productionPrompt, productionDesign.artStyle, productionDesign.storyWorld.lock);
}

type StoryboardEventBlueprintPanel = {
  description?: string | null;
  lipSyncText?: string | null;
  voiceoverText?: string | null;
  locationName?: string | null;
  charactersJson?: string | null;
  propsJson?: string | null;
  startStateJson?: string | null;
  endStateJson?: string | null;
  motionBeatsJson?: string | null;
  worldContextJson?: string | null;
  vfxCuesJson?: string | null;
  sfxCuesJson?: string | null;
  sourceEvidenceJson?: string | null;
  actingNotesJson?: string | null;
  photographyRules?: string | null;
};

export function compileStoryboardEventBlueprint(
  userPrompt: string,
  panel: StoryboardEventBlueprintPanel,
  episode?: { description?: string | null; novelText?: string | null },
  hasReferences = false,
) {
  const worldContext = asBlueprintRecord(parseStoredJsonValue(panel.worldContextJson, {}));
  const photography = asBlueprintRecord(parseStoredJsonValue(panel.photographyRules, {}));
  const state = asBlueprintRecord(parseStoredJsonValue(panel.startStateJson, {}));
  const pose = formatBlueprintRecord(state, ["environmentState"], userPrompt);
  const camera = formatBlueprintRecord(photography, ["cameraPath", "cameraEnd"], userPrompt);
  const missing = (names: string[]) => names.filter(name => !userPrompt.includes(name)).join("、");
  const characters = missing(parseStringArray(panel.charactersJson ?? null));
  const props = missing(parseStringArray(panel.propsJson ?? null));
  const location = panel.locationName?.trim();
  const additions = [
    location && !userPrompt.includes(location) && `场景：${location}`,
    characters && `角色：${characters}`,
    props && `道具：${props}`,
    pose && `姿态：${pose}`,
    camera && `构图：${camera}`,
    storyboardEnvironmentDirective(panel, episode, userPrompt),
    ...(hasReferences ? formatReferenceScopes(asBlueprintArray(worldContext.referenceScopes)) : []),
  ].filter(Boolean).join("\n");
  return [userPrompt, reconcileStoryboardPromptTime(additions, episode)]
    .filter(Boolean).join("\n");
}

type BlueprintRecord = Record<string, unknown>;

export type GenerationIterationDiagnostics = {
  failureCode: string;
  responsibilityLayer:
    | "storyboard"
    | "asset_reference"
    | "camera"
    | "action_physics"
    | "acting"
    | "continuity"
    | "provider"
    | "postproduction";
  changedVariables: string[];
  hypothesis: string;
  expectedImprovement: string;
  mustRemainUnchanged: string[];
  noImprovementCount: number;
};

const GENERATION_RESPONSIBILITY_LAYERS = new Set<
  GenerationIterationDiagnostics["responsibilityLayer"]
>([
  "storyboard",
  "asset_reference",
  "camera",
  "action_physics",
  "acting",
  "continuity",
  "provider",
  "postproduction",
]);

export function parseGenerationIterationDiagnostics(
  value: unknown,
): GenerationIterationDiagnostics | undefined {
  if (value === undefined || value === null) return undefined;
  const record = asBlueprintRecord(value);
  const responsibilityLayer = record.responsibilityLayer;
  const noImprovementCount = record.noImprovementCount;
  const changedVariables = stringArrayValue(record.changedVariables);
  const mustRemainUnchanged = stringArrayValue(record.mustRemainUnchanged);
  if (
    !blueprintText(record.failureCode, "") ||
    typeof responsibilityLayer !== "string" ||
    !GENERATION_RESPONSIBILITY_LAYERS.has(
      responsibilityLayer as GenerationIterationDiagnostics["responsibilityLayer"],
    ) ||
    !changedVariables.length ||
    !blueprintText(record.hypothesis, "") ||
    !blueprintText(record.expectedImprovement, "") ||
    !mustRemainUnchanged.length ||
    !Number.isInteger(noImprovementCount) ||
    Number(noImprovementCount) < 0
  )
    throw new ProjectAssetTaskError(
      "重生成诊断不完整：必须提供 failureCode、有效 responsibilityLayer、changedVariables、hypothesis、expectedImprovement、mustRemainUnchanged 和非负 noImprovementCount",
      400,
    );
  if (Number(noImprovementCount) >= 2)
    throw new ProjectAssetTaskError(
      "同一生成假设已连续两轮无改善，必须升级到上游分镜、资产、模型或人工审查，不能继续盲目重试",
      409,
    );
  return {
    failureCode: blueprintText(record.failureCode),
    responsibilityLayer:
      responsibilityLayer as GenerationIterationDiagnostics["responsibilityLayer"],
    changedVariables,
    hypothesis: blueprintText(record.hypothesis),
    expectedImprovement: blueprintText(record.expectedImprovement),
    mustRemainUnchanged,
    noImprovementCount: Number(noImprovementCount),
  };
}

function stringArrayValue(value: unknown) {
  return asBlueprintArray(value)
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim())
    .filter(Boolean);
}

function asBlueprintRecord(value: unknown): BlueprintRecord {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as BlueprintRecord)
    : {};
}

function asBlueprintArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function blueprintText(value: unknown, fallback = "未指定") {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (typeof value === "number" || typeof value === "boolean")
    return String(value);
  return fallback;
}

// Restrict image instructions to visible facts, without field names, versions
// or continuity records intended for internal use.
function formatBlueprintRecord(value: unknown, excludedKeys: string[], present: string): string {
  const labels: Record<string, string> = {
    leftHand: "左手", rightHand: "右手", holder: "持有者", gazeTarget: "视线", gaze: "视线",
  };
  function render(item: unknown): string {
    if (Array.isArray(item)) return item.map(render).filter(Boolean).join("；");
    if (item && typeof item === "object") {
      const entries = Object.entries(item)
        .filter(([key]) => !excludedKeys.includes(key) && !["assetVersion", "ambientAudioKey", "panelIndex"].includes(key))
        .map(([key, field]) => {
          const text = key === "name" ? blueprintText(field, "") : render(field);
          const label = labels[key];
          return text && label && !text.includes(label) ? `${label}：${text}` : text;
        }).filter(Boolean);
      return [...new Set(entries)].join("，");
    }
    if (typeof item !== "string") return "";
    const text = item.trim().replace(/[，。；]+$/u, "");
    return !text || /^(无|未指定|不适用|无额外规则|none|n\/a)$/iu.test(text) || present.includes(text) ? "" : text;
  }
  return render(value);
}

function formatReferenceScopes(scopes: unknown[]) {
  const groups = new Map<string, Set<string>>();
  for (const item of scopes) {
    const scope = asBlueprintRecord(item);
    const name = blueprintText(scope.assetName, "");
    const keep = stringArrayValue(scope.inherit).join("、");
    const omit = stringArrayValue(scope.exclude).join("、");
    const rule = [keep && `保留${keep}`, omit && `不沿用${omit}`].filter(Boolean).join("，");
    if (!rule || !name) continue;
    if (!groups.has(rule)) groups.set(rule, new Set());
    groups.get(rule)!.add(name);
  }
  return groups.size
    ? Array.from(groups, ([rule, names]) => `${[...names].join("、")}：${rule}。`)
    : ["沿用参考图的外观与空间布局，姿态和光线以本镜为准。"];
}

function compileStoryboardImageVisualProfile(item: StoryboardProductionDesign["visualProfiles"][number], frame: string) {
  const { spec } = item.profile;
  const details = [
    spec.visualIdentity, spec.shapeAndStructure, spec.surfaceAndStyling, spec.colorPalette,
    ...(item.kind === "场景" ? [spec.lightingAndPresentation] : []),
    ...spec.signatureDetails, ...(item.profile.source === "manual" ? spec.consistencyRules : []),
  ].map(value => value.trim().replace(/[，。；]+$/u, "")).filter(value => value && !frame.includes(value));
  const facts = [...new Set(details)];
  if (item.profile.source === "manual" && spec.negativePrompt && !frame.includes(spec.negativePrompt))
    facts.push(`避免：${spec.negativePrompt}`);
  return facts.length ? `${item.name}：${facts.join("，")}` : "";
}

function parseStoredJsonValue<T>(
  value: string | null | undefined,
  fallback: T,
): T {
  try {
    return value ? (JSON.parse(value) as T) : fallback;
  } catch {
    return fallback;
  }
}

function parseStoredProfile(value: string | null) {
  try {
    return value ? (JSON.parse(value) as unknown) : null;
  } catch {
    return null;
  }
}

async function loadAssetTargetContext(input: CreateProjectImageTaskInput) {
  if (input.targetType === "character") {
    const target = await prisma.novelCharacter.findFirst({
      where: {
        id: input.targetId,
        projectId: input.projectId,
        project: { userId: input.userId },
      },
      select: { name: true, introduction: true, profileJson: true },
    });
    if (!target) throw new ProjectAssetTaskError("目标资产不存在", 404);
    return {
      name: target.name,
      facts: [target.introduction, target.profileJson].filter(Boolean),
    };
  }
  if (input.targetType === "location") {
    const target = await prisma.novelLocation.findFirst({
      where: {
        id: input.targetId,
        projectId: input.projectId,
        project: { userId: input.userId },
      },
      select: { name: true, summary: true },
    });
    if (!target) throw new ProjectAssetTaskError("目标资产不存在", 404);
    return { name: target.name, facts: target.summary };
  }
  const target = await prisma.novelProp.findFirst({
    where: {
      id: input.targetId,
      projectId: input.projectId,
      project: { userId: input.userId },
    },
    select: { name: true, summary: true, metadataJson: true },
  });
  if (!target) throw new ProjectAssetTaskError("目标资产不存在", 404);
  return {
    name: target.name,
    facts: [target.summary, target.metadataJson].filter(Boolean),
  };
}

async function createTargetEntity(input: CreateProjectImageTaskInput, db: Prisma.TransactionClient = prisma) {
  if (input.targetType === "character") {
    const target = await db.novelCharacter.findFirst({
      where: {
        id: input.targetId,
        projectId: input.projectId,
        project: { userId: input.userId },
      },
      select: { id: true },
    });
    if (!target) throw new ProjectAssetTaskError("目标资产不存在", 404);
    if (input.targetAppearanceId) {
      const appearance = await db.characterAppearance.findFirst({
        where: {
          id: input.targetAppearanceId,
          characterId: input.targetId,
          character: { projectId: input.projectId },
        },
        select: { id: true },
      });
      if (!appearance) throw new ProjectAssetTaskError("角色外观不存在", 404);
      return { id: appearance.id, entityType: "character_appearance" as const };
    }
    const row = await db.characterAppearance.create({
      data: {
        id: randomUUID(),
        characterId: input.targetId,
        appearanceIndex: await nextAppearanceIndex(input.targetId, db),
        description: input.prompt,
      },
    });
    return { id: row.id, entityType: "character_appearance" as const };
  }

  if (input.targetType === "location") {
    const target = await db.novelLocation.findFirst({
      where: {
        id: input.targetId,
        projectId: input.projectId,
        project: { userId: input.userId },
      },
      select: { id: true },
    });
    if (!target) throw new ProjectAssetTaskError("目标资产不存在", 404);
    const row = await db.locationImage.create({
      data: {
        id: randomUUID(),
        locationId: input.targetId,
        imageIndex: await nextLocationIndex(input.targetId, db),
        description: input.prompt,
      },
    });
    return { id: row.id, entityType: "location_image" as const };
  }

  const prop = await db.novelProp.findFirst({
    where: {
      id: input.targetId,
      projectId: input.projectId,
      project: { userId: input.userId },
    },
    select: { id: true },
  });
  if (!prop) throw new ProjectAssetTaskError("目标资产不存在", 404);
  return { id: prop.id, entityType: "prop" as const };
}

async function findExplicitReferenceImages(input: CreateProjectImageTaskInput) {
  const assets = await listOwnedProjectMediaAssets(
    input.userId,
    input.projectId,
    input.referenceAssetIds ?? [],
    ["image"],
  );
  return assets.map((asset) => ({
    url: asset.url,
    storageKey: asset.storageKey ?? undefined,
    mimeType: asset.mimeType ?? undefined,
  }));
}

async function findSelectedReferenceImages(input: CreateProjectImageTaskInput) {
  if (input.targetType === "character") {
    const rows = await prisma.characterAppearance.findMany({
      where: {
        characterId: input.targetId,
        selected: true,
        imageAsset: { url: { not: null } },
      },
      include: {
        imageAsset: { select: { id: true, url: true, storageKey: true, mimeType: true } },
      },
      orderBy: { updatedAt: "desc" },
      take: 3,
    });
    return rows.flatMap((row) =>
      row.imageAsset?.url
        ? [
            {
              url: row.imageAsset.url,
              storageKey: row.imageAsset.storageKey ?? undefined,
              mimeType: row.imageAsset.mimeType ?? undefined,
            },
          ]
        : [],
    );
  }

  if (input.targetType === "location") {
    const rows = await prisma.locationImage.findMany({
      where: {
        locationId: input.targetId,
        selected: true,
        imageAsset: { url: { not: null } },
      },
      include: {
        imageAsset: { select: { id: true, url: true, storageKey: true, mimeType: true } },
      },
      orderBy: { updatedAt: "desc" },
      take: 3,
    });
    return rows.flatMap((row) =>
      row.imageAsset?.url
        ? [
            {
              url: row.imageAsset.url,
              storageKey: row.imageAsset.storageKey ?? undefined,
              mimeType: row.imageAsset.mimeType ?? undefined,
            },
          ]
        : [],
    );
  }

  const references = await prisma.assetReference.findMany({
    where: {
      projectId: input.projectId,
      entityType: "prop",
      entityId: input.targetId,
      role: "selected",
      mediaAsset: { kind: "image", url: { not: null } },
    },
    include: {
      mediaAsset: { select: { id: true, url: true, storageKey: true, mimeType: true } },
    },
    orderBy: { createdAt: "desc" },
    take: 3,
  });
  return references.flatMap((reference) =>
    reference.mediaAsset.url
      ? [
          {
            url: reference.mediaAsset.url,
            storageKey: reference.mediaAsset.storageKey ?? undefined,
            mimeType: reference.mediaAsset.mimeType ?? undefined,
          },
        ]
      : [],
  );
}

async function findStoryboardReferenceImages(input: {
  projectId: string;
  characters: string[];
  props?: string[];
  locationName: string | null;
}) {
  const references = await findNamedStoryboardImages(input);
  const seen = new Set<string>();
  return references.flatMap(({ image }) => {
    if (seen.has(image.url)) return [];
    seen.add(image.url);
    return [image];
  }).slice(0, 9);
}

async function findNamedStoryboardImages(input: {
  projectId: string;
  characters: string[];
  props?: string[];
  locationName: string | null;
}) {
  const references: { name: string; image: MediaReferenceImage }[] = [];
  const names = input.characters.map((name) => name.trim()).filter(Boolean);
  if (names.length) {
    const characters = await prisma.novelCharacter.findMany({
      where: {
        projectId: input.projectId,
        OR: names.flatMap((name) => [
          { name },
          { aliases: { contains: JSON.stringify(name) } },
        ]),
      },
      select: {
        name: true,
        aliases: true,
        appearances: {
          where: { selected: true, imageAsset: { url: { not: null } } },
          include: {
            imageAsset: {
              select: { id: true, url: true, storageKey: true, mimeType: true },
            },
          },
          orderBy: { updatedAt: "desc" },
          take: 1,
        },
      },
    });
    for (const name of names) {
      const asset = characterReference(characters, name)?.appearances[0]?.imageAsset;
      if (asset?.url)
        references.push({ name, image: {
          assetId: asset.id,
          url: asset.url,
          storageKey: asset.storageKey ?? undefined,
          mimeType: asset.mimeType ?? undefined,
        } });
    }
  }
  if (input.locationName?.trim()) {
    const location = await prisma.novelLocation.findFirst({
      where: { projectId: input.projectId, name: input.locationName.trim() },
      select: {
        images: {
          where: { selected: true, imageAsset: { url: { not: null } } },
          include: {
            imageAsset: {
              select: { id: true, url: true, storageKey: true, mimeType: true },
            },
          },
          orderBy: { updatedAt: "desc" },
          take: 1,
        },
      },
    });
    const asset = location?.images[0]?.imageAsset;
    if (asset?.url)
      references.push({ name: input.locationName.trim(), image: {
        assetId: asset.id,
        url: asset.url,
        storageKey: asset.storageKey ?? undefined,
        mimeType: asset.mimeType ?? undefined,
      } });
  }
  const propNames =
    input.props?.map((name) => name.trim()).filter(Boolean) ?? [];
  if (propNames.length) {
    const props = await prisma.novelProp.findMany({
      where: { projectId: input.projectId, name: { in: propNames } },
      select: { id: true, name: true },
    });
    if (props.length) {
      const propAssets = await prisma.assetReference.findMany({
        where: {
          projectId: input.projectId,
          entityType: "prop",
          entityId: { in: props.map((prop) => prop.id) },
          role: "selected",
          mediaAsset: { kind: "image", url: { not: null } },
        },
        select: {
          entityId: true,
          mediaAsset: {
            select: { id: true, url: true, storageKey: true, mimeType: true },
          },
        },
      });
      for (const reference of propAssets) {
        const asset = reference.mediaAsset;
        const name = props.find(prop => prop.id === reference.entityId)?.name;
        if (name && asset.url)
          references.push({ name, image: {
            assetId: asset.id,
            url: asset.url,
            storageKey: asset.storageKey ?? undefined,
            mimeType: asset.mimeType ?? undefined,
          } });
      }
    }
  }
  return references;
}

type VideoMentionPanel = { charactersJson: string | null; propsJson: string | null; locationName: string | null };

function videoMentionShot(panel: VideoMentionPanel) {
  return { characters: parseStringArray(panel.charactersJson), props: parseStringArray(panel.propsJson), locationName: panel.locationName };
}

// Add only named images to supported reference-image requests, leaving the
// selected opening frame and any explicit canvas bindings authoritative.
async function addVideoMentionImages(input: {
  projectId: string; protocol?: string; model?: string; mode?: string;
  panel: VideoMentionPanel; prompt: string; references: MediaReferenceImage[]; limit: number;
}) {
  const index = new Map<string, number>();
  const agnes = input.protocol === "openai-compatible" && /^agnes-video-2\.5-flash$/iu.test(input.model ?? "");
  const arkReferences = input.protocol === "volcengine-ark" && /seedance.*2[._-]0/iu.test(input.model ?? "") &&
    input.references.every(ref => ref.role === "reference_image");
  if (input.mode === "first-last" || input.limit <= input.references.length || (!agnes && !arkReferences) || !input.prompt.includes("@")) return index;
  const shot = videoMentionShot(input.panel);
  const names = new Set(videoPromptMentionMatches(input.prompt, shotPromptMentions(shot)).map(match => match.name));
  if (!names.size) return index;
  const images = await findNamedStoryboardImages({ projectId: input.projectId,
    characters: shot.characters.filter(name => names.has(name)), props: shot.props.filter(name => names.has(name)),
    locationName: shot.locationName && names.has(shot.locationName) ? shot.locationName : null,
  });
  for (const { name, image } of images) {
    if (index.has(name)) continue;
    const existing = input.references.findIndex(ref => (ref.assetId && ref.assetId === image.assetId) || ref.url === image.url);
    if (existing >= 0) index.set(name, existing + 1);
    else if (input.references.length < input.limit) {
      input.references.push({ ...image, role: "reference_image" });
      index.set(name, input.references.length);
    }
  }
  return index;
}

function resolveVideoMentions(prompt: string, panel: VideoMentionPanel, images: Map<string, number>,
  sound: ProductionConfigurationSnapshot["sound"], audioCount: number) {
  if (!/[@#]/u.test(prompt)) return prompt;
  const profiles = sound.voiceProfiles ?? [];
  const ids = videoVoicePresetIds(sound);
  const mentions = shotPromptMentions(videoMentionShot(panel), profiles.map(({ speaker }) => speaker));
  return videoPromptMentionMatches(prompt, mentions).reverse().reduce((text, { start, end, name, kind }) => {
    const imageNumber = kind === "voice" ? undefined : images.get(name);
    const profile = kind === "voice" && sound.mode === "native" ? profiles.find(item => item.speaker === name) : undefined;
    const audioNumber = profile?.voicePresetId ? ids.indexOf(profile.voicePresetId) + 1 : 0;
    const context = [
      imageNumber && `Reference image ${imageNumber}`,
      audioNumber > 0 && audioNumber <= audioCount && `Reference audio ${audioNumber}`,
    ].filter(Boolean).join(" · ");
    return text.slice(0, start) + (context ? `${name} (${context})` : name) + text.slice(end);
  }, prompt);
}

function storyboardEnvironmentDirective(
  panel: Pick<StoryboardEventBlueprintPanel, "startStateJson" | "endStateJson">,
  episode: { description?: string | null; novelText?: string | null } | undefined,
  present: string,
) {
  const start = asBlueprintRecord(parseStoredJsonValue(panel.startStateJson, {}));
  const end = asBlueprintRecord(parseStoredJsonValue(panel.endStateJson, {}));
  const environment = asBlueprintRecord(start.environmentState);
  const fallback = asBlueprintRecord(end.environmentState);
  const time = stableEpisodeTimeOfDay(episode);
  const summary = formatBlueprintRecord({
    ...environment,
    weather: environment.weather ?? fallback.weather,
    keyLightSource: environment.keyLightSource ?? fallback.keyLightSource,
    lightDirection: environment.lightDirection ?? fallback.lightDirection,
    particles: environment.particles ?? fallback.particles,
  }, [], present);
  const light = time === "night" ? "夜间实景光" : time === "day" ? "日间实景光" : "";
  const values = [light && !present.includes(light) && !summary.includes(light) && light, summary].filter(Boolean);
  return values.length ? `环境：${values.join("，")}` : "";
}

function reconcileStoryboardPromptTime(
  value: string,
  episode?: { description?: string | null; novelText?: string | null },
) {
  const time = stableEpisodeTimeOfDay(episode);
  if (time === "night")
    return value
      .replace(/窗外(?:左侧|右侧)?自然光/gi, "窗外低照度夜色")
      .replace(/soft natural daylight(?: from [^,;\n]+)?/gi, "低照度夜间实景光")
      .replace(/窗外日光|日光|阳光/gi, "夜间环境光")
      .replace(/自然光/gi, "低照度夜间实景光");
  if (time === "day")
    return value
      .replace(/深夜|夜间|冬夜/gu, "白天")
      .replace(/月光/gu, "日间实景光")
      .replace(/cold winter night|moonlight|nighttime/gi, "日间自然环境");
  return value;
}

function stableEpisodeTimeOfDay(episode?: {
  description?: string | null;
  novelText?: string | null;
}): "day" | "night" | null {
  const description = episode?.description?.trim() ?? "";
  const source = episode?.novelText?.trim() ?? "";
  const context = `${description}\n${source}`;
  if (!context.trim()) return null;
  const nightMatch = context.match(
    /夜幕降临|入夜|深夜|夜色|冬夜|夜晚|夜间|傍晚|黄昏|暮色|after nightfall|at night|nighttime|evening|dusk/i,
  );
  const dayMatch = context.match(
    /白昼|白天|日间|清晨|早晨|正午|中午|下午|daytime|morning|noon|afternoon/i,
  );
  if (!nightMatch && !dayMatch) return null;
  const firstTime =
    nightMatch && (!dayMatch || (nightMatch.index ?? 0) < (dayMatch.index ?? 0))
      ? "night"
      : "day";
  const transitionPattern =
    firstTime === "night"
      ? /次日|翌日|第二天|天亮|破晓|清晨|早晨|正午|中午|下午|白昼|白天|日间|next day|dawn|morning|noon|afternoon|daytime/i
      : /当晚|入夜|夜幕降临|深夜|夜色|夜晚|夜间|傍晚|黄昏|暮色|that night|nightfall|nighttime|evening|dusk/i;
  return transitionPattern.test(
    context.slice(
      firstTime === "night"
        ? (nightMatch?.index ?? 0) + nightMatch![0].length
        : (dayMatch?.index ?? 0) + dayMatch![0].length,
    ),
  )
    ? null
    : firstTime;
}

function parseStringArray(value: string | null) {
  try {
    const parsed = value ? JSON.parse(value) : [];
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string")
      : [];
  } catch {
    return [];
  }
}

async function nextAppearanceIndex(characterId: string, db: Prisma.TransactionClient) {
  const row = await db.characterAppearance.findFirst({
    where: { characterId },
    orderBy: { appearanceIndex: "desc" },
    select: { appearanceIndex: true },
  });
  return (row?.appearanceIndex ?? -1) + 1;
}

async function nextLocationIndex(locationId: string, db: Prisma.TransactionClient) {
  const row = await db.locationImage.findFirst({
    where: { locationId },
    orderBy: { imageIndex: "desc" },
    select: { imageIndex: true },
  });
  return (row?.imageIndex ?? -1) + 1;
}

export class ProjectAssetTaskError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

async function enqueueProjectTask(
  userId: string,
  task: Parameters<typeof enqueuePersistedMediaTask>[1],
) {
  try {
    return await enqueuePersistedMediaTask(userId, task);
  } catch (error) {
    if (error instanceof BillingError)
      throw new ProjectAssetTaskError(error.message, error.status);
    throw error;
  }
}
