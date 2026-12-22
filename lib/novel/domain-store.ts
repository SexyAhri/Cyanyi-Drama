import { randomUUID } from "node:crypto";

import { Prisma } from "@prisma/client";

import {
  mergeCanonicalSummary,
  sanitizeCanonicalSummary,
} from "@/lib/assets/canonical-summary";
import { prisma } from "@/lib/server/prisma";
import { archiveStoryboard } from "./storyboard-history";
import { markAssetDependentPanelsStale, type ChangedProjectAsset } from "@/lib/media/asset-dependencies";
import { spatialAuditSchema } from "@/lib/media/visual-review-contract";
import { preserveShotBindings, projectRegistry, registrySelect } from "@/lib/production/visual-bindings";
import type {
  CharacterAppearanceRecord,
  LocationImageRecord,
  NovelCharacterRecord,
  NovelLocationRecord,
  StoryboardPanelRecord,
  StoryboardPromptDesignDetails,
  StoryboardRecord,
} from "./domain-types";

const characterInclude = {
  appearances: { orderBy: { appearanceIndex: "asc" as const } },
} as const;
const locationInclude = {
  images: { orderBy: { imageIndex: "asc" as const } },
} as const;
const storyboardInclude = {
  panels: {
    include: {
      videoSegments: { orderBy: { segmentIndex: "asc" as const } },
    },
    orderBy: { panelIndex: "asc" as const },
  },
} as const;

export async function listNovelCharacters(userId: string, projectId: string) {
  if (!(await ownsProject(userId, projectId))) return null;
  const rows = await prisma.novelCharacter.findMany({
    where: { projectId },
    include: characterInclude,
    orderBy: { name: "asc" },
  });
  return rows.map(toCharacter);
}

export async function upsertNovelCharacters(
  userId: string,
  projectId: string,
  input: Array<{
    name: string;
    aliases?: string[];
    profile?: Record<string, unknown>;
    introduction?: string | null;
  }>,
) {
  if (!(await ownsProject(userId, projectId))) return null;
  const result = [] as NovelCharacterRecord[];
  const changedAssets: ChangedProjectAsset[] = [];
  for (const item of input) {
    const name = item.name.trim();
    if (!name) continue;
    const row = await prisma.novelCharacter.upsert({
      where: { projectId_name: { projectId, name } },
      create: {
        id: randomUUID(),
        projectId,
        name,
        aliases: stringifyArray(item.aliases),
        profileJson: stringifyObject(item.profile),
        introduction: item.introduction?.trim() || null,
        appearances: undefined,
      },
      update: {
        aliases: stringifyArray(item.aliases),
        profileJson: stringifyObject(item.profile),
        introduction: item.introduction?.trim() || null,
      },
      include: characterInclude,
    });
    result.push(toCharacter(row));
    changedAssets.push({ kind: "character", name, fields: ["profile", "aliases", "introduction"] });
  }
  await markAssetDependentPanelsStale(prisma, { userId, projectId, assets: changedAssets });
  return result;
}

export async function listNovelLocations(userId: string, projectId: string) {
  if (!(await ownsProject(userId, projectId))) return null;
  const rows = await prisma.novelLocation.findMany({
    where: { projectId },
    include: locationInclude,
    orderBy: { name: "asc" },
  });
  return rows.map(toLocation);
}

export async function upsertNovelLocations(
  userId: string,
  projectId: string,
  input: Array<{ name: string; summary?: string | null }>,
  options: { summaryMode?: "replace" | "merge" } = {},
) {
  if (!(await ownsProject(userId, projectId))) return null;
  const result = [] as NovelLocationRecord[];
  const changedAssets: ChangedProjectAsset[] = [];
  for (const item of input) {
    const name = item.name.trim();
    if (!name) continue;
    const existing =
      options.summaryMode === "merge"
        ? await prisma.novelLocation.findUnique({
            where: { projectId_name: { projectId, name } },
            select: { summary: true },
          })
        : null;
    const summary =
      options.summaryMode === "merge"
        ? mergeCanonicalSummary(existing?.summary, item.summary)
        : sanitizeCanonicalSummary(item.summary);
    const row = await prisma.novelLocation.upsert({
      where: { projectId_name: { projectId, name } },
      create: {
        id: randomUUID(),
        projectId,
        name,
        summary,
      },
      update: { summary },
      include: locationInclude,
    });
    result.push(toLocation(row));
    changedAssets.push({ kind: "location", name, fields: ["summary"] });
  }
  await markAssetDependentPanelsStale(prisma, { userId, projectId, assets: changedAssets });
  return result;
}

export async function getStoryboard(
  userId: string,
  projectId: string,
  episodeId: string,
) {
  const row = await prisma.storyboard.findFirst({
    where: { projectId, episodeId, project: { userId } },
    include: storyboardInclude,
  });
  return row ? toStoryboard(row) : null;
}

export async function saveStoryboard(
  userId: string,
  projectId: string,
  episodeId: string,
  input: {
    expectedVersion?: number | null;
    archivePrevious?: boolean;
    status?: string;
    sourceHash?: string | null;
    preserveImagePrompts?: boolean;
    panels: Array<{
      id?: string;
      panelIndex: number;
      sceneNumber?: number | null;
      clipId?: string | null;
      clipPanelIndex?: number | null;
      shotType?: string | null;
      cameraMove?: string | null;
      description?: string | null;
      locationName?: string | null;
      characters?: string[];
      props?: string[];
      imagePrompt?: string | null;
      videoPrompt?: string | null;
      imagePromptDesign?: StoryboardPromptDesignDetails | null;
      videoPromptDesign?: StoryboardPromptDesignDetails | null;
      firstLastFramePromptDesign?: StoryboardPromptDesignDetails | null;
      phase?: string;
      status?: string;
      srtStart?: number | null;
      srtEnd?: number | null;
      durationSeconds?: number | null;
      subtitleText?: string | null;
      speakingCharacter?: string | null;
      lipSyncText?: string | null;
      voiceoverText?: string | null;
      startState?: Record<string, unknown>;
      endState?: Record<string, unknown>;
      motionBeats?: Array<Record<string, unknown>>;
      productionBeatIds?: string[];
      worldContext?: Record<string, unknown>;
      vfxCues?: Array<Record<string, unknown>>;
      sfxCues?: Array<Record<string, unknown>>;
      actingNotes?: Record<string, unknown>;
      photographyRules?: string | null;
      firstLastFramePrompt?: string | null;
      linkedToNextPanel?: boolean;
      sourceEvidence?: string[];
    }>;
  },
) {
  if (
    !(await prisma.episode.count({
      where: { id: episodeId, projectId, project: { userId } },
    }))
  )
    return null;
  const row = await prisma.$transaction(async (tx) => {
    if (input.expectedVersion !== undefined && input.expectedVersion !== null) {
      const locked = await tx.storyboard.updateMany({
        where: { episodeId, projectId, version: input.expectedVersion },
        data: { version: { increment: 0 } },
      });
      if (!locked.count)
        throw new Error("分镜已在其他页面更新，请重新加载后再保存");
      if (input.archivePrevious)
        await archiveStoryboard(tx, { userId, projectId, episodeId });
    }
    const clipIds = Array.from(
      new Set(
        input.panels.flatMap((panel) => (panel.clipId ? [panel.clipId] : [])),
      ),
    );
    if (
      input.panels.some(
        (panel) =>
          (panel.clipId == null) !== (panel.clipPanelIndex == null) ||
          (panel.clipPanelIndex !== undefined &&
            panel.clipPanelIndex !== null &&
            (!Number.isInteger(panel.clipPanelIndex) ||
              panel.clipPanelIndex < 0)),
      )
    )
      throw new Error("STORYBOARD_PANEL_CLIP_IDENTITY_INVALID");
    if (
      clipIds.length &&
      (await tx.storyClip.count({
        where: { id: { in: clipIds }, episodeId, projectId },
      })) !== clipIds.length
    )
      throw new Error("STORYBOARD_PANEL_CLIP_NOT_FOUND");
    const select = { id: true, project: { select: registrySelect } } as const;
    const storyboard = input.expectedVersion === null ? await tx.storyboard.create({
      select,
      data: {
        id: randomUUID(), projectId, episodeId,
        status: input.status ?? "draft", sourceHash: input.sourceHash ?? null,
      },
    }) : await tx.storyboard.upsert({
      select,
      where: { episodeId },
      create: {
        id: randomUUID(),
        projectId,
        episodeId,
        status: input.status ?? "draft",
        sourceHash: input.sourceHash ?? null,
      },
      update: {
        status: input.status ?? "draft",
        sourceHash: input.sourceHash ?? null,
        version: { increment: 1 },
      },
    });
    const registry = projectRegistry(storyboard.project);
    const existingPanels = await tx.storyboardPanel.findMany({
      where: { storyboardId: storyboard.id },
      select: {
        id: true,
        clipId: true,
        clipPanelIndex: true,
        panelIndex: true,
        imagePrompt: true,
        videoPrompt: true,
        firstLastFramePrompt: true,
        durationSeconds: true,
        imageAssetId: true,
        videoAssetId: true,
        worldContextJson: true,
        propsJson: true,
        speakingCharacter: true,
        lipSyncText: true,
        imagePromptDesignJson: true,
        videoPromptDesignJson: true,
        firstLastFramePromptDesignJson: true,
      },
    });
    const existingByIdentity = new Map(
      existingPanels.map((panel) => [panelIdentity(panel), panel]),
    );
    const existingById = new Map(
      existingPanels.map((panel) => [panel.id, panel]),
    );
    if (existingPanels.length) {
      const largestIndex = existingPanels.reduce(
        (largest, panel) => Math.max(largest, panel.panelIndex),
        0,
      );
      await tx.storyboardPanel.updateMany({
        where: { storyboardId: storyboard.id },
        data: {
          panelIndex: { increment: largestIndex + input.panels.length + 1 },
        },
      });
    }
    const retainedIds: string[] = [];
    for (const [index, panel] of input.panels.entries()) {
      const identity = panelIdentity({
        clipId: panel.clipId ?? null,
        clipPanelIndex: panel.clipPanelIndex ?? null,
        panelIndex: panel.panelIndex ?? index,
      });
      const existingPanel =
        (panel.id ? existingById.get(panel.id) : undefined) ??
        (!panel.id ? existingByIdentity.get(identity) : undefined);
      const id = existingPanel?.id ?? randomUUID();
      const imagePrompt =
        input.preserveImagePrompts && existingPanel?.imagePrompt?.trim()
          ? existingPanel.imagePrompt
          : editablePrompt(panel.imagePrompt);
      const videoPrompt =
        input.preserveImagePrompts &&
        existingPanel?.videoPromptDesignJson &&
        existingPanel.videoPrompt?.trim()
          ? existingPanel.videoPrompt
          : editablePrompt(panel.videoPrompt);
      const firstLastFramePrompt =
        panel.firstLastFramePrompt === undefined
          ? (existingPanel?.firstLastFramePrompt ?? null)
          : editablePrompt(panel.firstLastFramePrompt);
      const imageInputsChanged = Boolean(
        existingPanel && !sameText(imagePrompt, existingPanel.imagePrompt),
      );
      const videoInputsChanged = Boolean(
        existingPanel &&
          (!sameText(videoPrompt, existingPanel.videoPrompt) ||
            !sameText(firstLastFramePrompt, existingPanel.firstLastFramePrompt) ||
            finiteNumber(panel.durationSeconds) !==
              existingPanel.durationSeconds),
      );
      const dialogueChanged = Boolean(
        existingPanel &&
          (!sameText(
            panel.speakingCharacter,
            existingPanel.speakingCharacter,
          ) ||
            !sameText(panel.lipSyncText, existingPanel.lipSyncText)),
      );
      retainedIds.push(id);
      const data = {
        clipId: panel.clipId ?? null,
        clipPanelIndex: panel.clipPanelIndex ?? null,
        panelIndex: panel.panelIndex ?? index,
        sceneNumber:
          typeof panel.sceneNumber === "number" ? panel.sceneNumber : null,
        shotType: panel.shotType?.trim() || null,
        cameraMove: panel.cameraMove?.trim() || null,
        description: panel.description?.trim() || null,
        locationName: panel.locationName?.trim() || null,
        charactersJson: stringifyArray(panel.characters),
        propsJson: stringifyArray(panel.props),
        imagePrompt,
        videoPrompt,
        imagePromptDesignJson: promptDesignJson(
          panel.imagePromptDesign,
          existingPanel?.imagePromptDesignJson,
          Boolean(input.preserveImagePrompts) ||
            sameText(panel.imagePrompt, existingPanel?.imagePrompt),
        ),
        videoPromptDesignJson: promptDesignJson(
          panel.videoPromptDesign,
          existingPanel?.videoPromptDesignJson,
          (Boolean(input.preserveImagePrompts) &&
            Boolean(existingPanel?.videoPromptDesignJson)) ||
            sameText(panel.videoPrompt, existingPanel?.videoPrompt),
        ),
        firstLastFramePromptDesignJson: promptDesignJson(
          panel.firstLastFramePromptDesign,
          existingPanel?.firstLastFramePromptDesignJson,
          sameText(firstLastFramePrompt, existingPanel?.firstLastFramePrompt),
        ),
        phase: panel.phase?.trim() || "phase1",
        status: panel.status?.trim() || "draft",
        srtStart: finiteNumber(panel.srtStart),
        srtEnd: finiteNumber(panel.srtEnd),
        durationSeconds: finiteNumber(panel.durationSeconds),
        subtitleText: panel.subtitleText?.trim() || null,
        speakingCharacter: panel.speakingCharacter?.trim() || null,
        lipSyncText: panel.lipSyncText?.trim() ? panel.lipSyncText : null,
        voiceoverText: panel.voiceoverText?.trim() ? panel.voiceoverText : null,
        startStateJson: stringifyObject(panel.startState),
        endStateJson: stringifyObject(panel.endState),
        motionBeatsJson: stringifyObjectArray(panel.motionBeats),
        productionBeatIdsJson: stringifyArray(panel.productionBeatIds),
        worldContextJson: stringifyObject(
          preserveShotBindings(panel, existingPanel, imageInputsChanged || videoInputsChanged, registry, !input.archivePrevious),
        ),
        vfxCuesJson: stringifyObjectArray(panel.vfxCues),
        sfxCuesJson: stringifyObjectArray(panel.sfxCues),
        actingNotesJson: stringifyObject(panel.actingNotes),
        photographyRules: panel.photographyRules?.trim() || null,
        firstLastFramePrompt,
        linkedToNextPanel: panel.linkedToNextPanel ?? false,
        sourceEvidenceJson: stringifyArray(panel.sourceEvidence),
        ...(imageInputsChanged ? { imageAssetId: null } : {}),
        ...(imageInputsChanged || videoInputsChanged
          ? { videoAssetId: null }
          : {}),
        ...(imageInputsChanged || videoInputsChanged || dialogueChanged
          ? { lipSyncAssetId: null }
          : {}),
      };
      await tx.storyboardPanel.upsert({
        where: { id },
        create: { id, storyboardId: storyboard.id, ...data },
        update: data,
      });
      if (imageInputsChanged || videoInputsChanged)
        await tx.storyboardVideoSegment.deleteMany({ where: { panelId: id } });
    }
    await tx.storyboardPanel.deleteMany({
      where: {
        storyboardId: storyboard.id,
        ...(retainedIds.length ? { id: { notIn: retainedIds } } : {}),
      },
    });
    return tx.storyboard.findUniqueOrThrow({
      where: { id: storyboard.id },
      include: storyboardInclude,
    });
  });
  return toStoryboard(row);
}

async function ownsProject(userId: string, projectId: string) {
  return (await prisma.project.count({ where: { id: projectId, userId } })) > 0;
}

function stringifyArray(value?: string[]) {
  return value?.length ? JSON.stringify(value) : null;
}
function stringifyObject(value?: Record<string, unknown>) {
  return value && Object.keys(value).length ? JSON.stringify(value) : null;
}
function stringifyObjectArray(value?: Array<Record<string, unknown>>) {
  return value?.length ? JSON.stringify(value) : null;
}
function finiteNumber(value?: number | null) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}
function panelIdentity(panel: {
  clipId: string | null;
  clipPanelIndex: number | null;
  panelIndex: number;
}) {
  return panel.clipId !== null && panel.clipPanelIndex !== null
    ? `clip:${panel.clipId}:${panel.clipPanelIndex}`
    : `panel:${panel.panelIndex}`;
}
function parseArray(value: string | null) {
  try {
    const parsed = value ? JSON.parse(value) : [];
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string")
      : [];
  } catch {
    return [];
  }
}
function parseObject(value: string | null) {
  try {
    const parsed = value ? JSON.parse(value) : {};
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}
function parseObjectArray(value: string | null) {
  try {
    const parsed = value ? JSON.parse(value) : [];
    return Array.isArray(parsed)
      ? parsed.filter(
          (item): item is Record<string, unknown> =>
            Boolean(item) && typeof item === "object" && !Array.isArray(item),
        )
      : [];
  } catch {
    return [];
  }
}

function visibleProfile(value: string | null) {
  // Revision history is served only by the per-asset review endpoint.
  const current = parseObject(value);
  delete current.history;
  return current;
}

function toCharacter(
  row: Prisma.NovelCharacterGetPayload<{ include: typeof characterInclude }>,
): NovelCharacterRecord {
  return {
    id: row.id,
    projectId: row.projectId,
    name: row.name,
    aliases: parseArray(row.aliases),
    profile: parseObject(row.profileJson),
    visualProfile: visibleProfile(row.visualProfileJson),
    introduction: row.introduction,
    confirmed: row.confirmed,
    appearances: row.appearances.map(toAppearance),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
function toAppearance(
  row: Prisma.CharacterAppearanceGetPayload<Record<string, never>>,
): CharacterAppearanceRecord {
  return {
    id: row.id,
    characterId: row.characterId,
    appearanceIndex: row.appearanceIndex,
    description: row.description,
    imageAssetId: row.imageAssetId,
    selected: row.selected,
    metadata: parseObject(row.metadataJson),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
function toLocation(
  row: Prisma.NovelLocationGetPayload<{ include: typeof locationInclude }>,
): NovelLocationRecord {
  return {
    id: row.id,
    projectId: row.projectId,
    name: row.name,
    summary: row.summary,
    visualProfile: visibleProfile(row.visualProfileJson),
    selectedImageId: row.selectedImageId,
    images: row.images.map(toLocationImage),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
function toLocationImage(
  row: Prisma.LocationImageGetPayload<Record<string, never>>,
): LocationImageRecord {
  return {
    id: row.id,
    locationId: row.locationId,
    imageIndex: row.imageIndex,
    description: row.description,
    availableSlots: parseArray(row.availableSlots),
    imageAssetId: row.imageAssetId,
    selected: row.selected,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
function toStoryboard(
  row: Prisma.StoryboardGetPayload<{ include: typeof storyboardInclude }>,
): StoryboardRecord {
  return {
    id: row.id,
    projectId: row.projectId,
    episodeId: row.episodeId,
    status: row.status,
    version: row.version,
    sourceHash: row.sourceHash,
    panels: row.panels.map(toPanel),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
function toPanel(
  row: Prisma.StoryboardGetPayload<{
    include: typeof storyboardInclude;
  }>["panels"][number],
): StoryboardPanelRecord {
  return {
    id: row.id,
    storyboardId: row.storyboardId,
    clipId: row.clipId,
    clipPanelIndex: row.clipPanelIndex,
    panelIndex: row.panelIndex,
    sceneNumber: row.sceneNumber,
    shotType: row.shotType,
    cameraMove: row.cameraMove,
    description: row.description,
    locationName: row.locationName,
    characters: parseArray(row.charactersJson),
    props: parseArray(row.propsJson),
    imagePrompt: row.imagePrompt,
    videoPrompt: row.videoPrompt,
    imagePromptDesign: parsePromptDesign(row.imagePromptDesignJson),
    videoPromptDesign: parsePromptDesign(row.videoPromptDesignJson),
    firstLastFramePromptDesign: parsePromptDesign(
      row.firstLastFramePromptDesignJson,
    ),
    phase: row.phase,
    status: row.status,
    srtStart: row.srtStart,
    srtEnd: row.srtEnd,
    durationSeconds: row.durationSeconds,
    subtitleText: row.subtitleText,
    speakingCharacter: row.speakingCharacter,
    lipSyncText: row.lipSyncText,
    voiceoverText: row.voiceoverText,
    startState: parseObject(row.startStateJson),
    endState: parseObject(row.endStateJson),
    motionBeats: parseObjectArray(row.motionBeatsJson),
    productionBeatIds: parseArray(row.productionBeatIdsJson),
    worldContext: parseObject(row.worldContextJson),
    vfxCues: parseObjectArray(row.vfxCuesJson),
    sfxCues: parseObjectArray(row.sfxCuesJson),
    actingNotes: parseObject(row.actingNotesJson),
    photographyRules: row.photographyRules,
    firstLastFramePrompt: row.firstLastFramePrompt,
    linkedToNextPanel: row.linkedToNextPanel,
    sourceEvidence: parseArray(row.sourceEvidenceJson),
    imageAssetId: row.imageAssetId,
    videoAssetId: row.videoAssetId,
    videoSegments: row.videoSegments.map((segment) => ({
      id: segment.id,
      panelId: segment.panelId,
      taskId: segment.taskId,
      segmentIndex: segment.segmentIndex,
      startSeconds: segment.startSeconds,
      endSeconds: segment.endSeconds,
      durationSeconds: segment.durationSeconds,
      prompt: segment.prompt,
      action: segment.action,
      model: segment.model,
      mode: segment.mode,
      videoAssetId: segment.videoAssetId,
      createdAt: segment.createdAt.toISOString(),
      updatedAt: segment.updatedAt.toISOString(),
    })),
    lipSyncAssetId: row.lipSyncAssetId,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function promptDesignJson(
  value: StoryboardPromptDesignDetails | null | undefined,
  existing: string | null | undefined,
  preserveExisting: boolean,
) {
  if (value === undefined) return preserveExisting ? (existing ?? null) : null;
  if (value === null) return null;
  return JSON.stringify({
    designNotes: cleanPromptDesignList(value.designNotes),
    continuitySafeguards: cleanPromptDesignList(value.continuitySafeguards),
    ...(value.spatialAudit ? { spatialAudit: spatialAuditSchema.parse(value.spatialAudit) } : {}),
  });
}

// A local AI edit must not change whitespace outside the selected text.
function editablePrompt(value: string | null | undefined) {
  return value?.trim() ? value : null;
}

function sameText(
  left: string | null | undefined,
  right: string | null | undefined,
) {
  return (left?.trim() || null) === (right?.trim() || null);
}

function parsePromptDesign(
  value: string | null,
): StoryboardPromptDesignDetails | null {
  const parsed = parseObject(value);
  const designNotes = cleanPromptDesignList(parsed.designNotes);
  const continuitySafeguards = cleanPromptDesignList(
    parsed.continuitySafeguards,
  );
  const audit = spatialAuditSchema.safeParse(parsed.spatialAudit);
  return designNotes.length || continuitySafeguards.length || audit.success
    ? { designNotes, continuitySafeguards, ...(audit.success ? { spatialAudit: audit.data } : {}) }
    : null;
}

function cleanPromptDesignList(value: unknown) {
  return Array.isArray(value)
    ? value.flatMap((item) =>
        typeof item === "string" && item.trim() ? [item.trim()] : [],
      )
    : [];
}
