import { reconcileEpisodeVoiceLines } from "@/lib/voice/reconcile";
import { createHash } from "node:crypto";

import { screenplayConversionSchema } from "@/lib/prompts/schemas";
import { initialVideoPrompt, videoPromptHeading } from "@/lib/production/initial-video-prompt";
import { projectShotRange } from "@/lib/production/project-shot-range";
import { separateDirection } from "@/lib/production/story-direction";
import { resolveShotProps } from "@/lib/production/shot-asset-links";
import { buildSceneReferenceSlots } from "@/lib/production/story-scene-references";
import { groupShotUnits, speechSeconds, splitTurn, timeMotionBeats, type ShotRange } from "@/lib/production/story-shot-plan";
import {
  listProductionClips,
  listProductionProps,
} from "@/lib/production/domain-store";
import type {
  ActionPhase,
  SfxCueType,
  VfxCueCategory,
} from "@/lib/production/action-cues";
import { getProjectArtStylePrompt } from "@/lib/projects/art-style";
import { prisma } from "@/lib/server/prisma";

import { parseApprovedScreenplay } from "./approved-screenplay-parser";
import { getStoryboard, saveStoryboard } from "./domain-store";
import { directorVoiceSegments } from "./storyboard-dialogue-timing";
import { directStoryboard } from "./storyboard-director";
import { buildDirectorScenes, defaultShotRange, joinSpeechFragments } from "./storyboard-scene-contract";
import {
  parseAssetVisualProfile,
  compileAssetVisualProfile,
} from "@/lib/assets/visual-profile";
import { readProductionTemplate } from "@/lib/prompts/production-rules";
import type { WorkflowRequestUpdate } from "@/lib/workflow/request-events";

type ProductionClip = NonNullable<
  Awaited<ReturnType<typeof listProductionClips>>
>[number];
type Screenplay = ReturnType<typeof screenplayConversionSchema.parse>;

export type ScriptToStoryboardStepInput = {
  projectId: string;
  episodeId: string;
  reviewStoryboard?: boolean;
  locale?: "en" | "zh";
  channelId?: string;
  model?: string;
};

export type ScriptToStoryboardRuntimeHooks = {
  assertActive: () => Promise<void>;
  loadArtifact?: (
    artifactType: string,
    refId: string,
  ) => Promise<unknown | null>;
  persistArtifact: (
    artifactType: string,
    refId: string,
    payload: unknown,
  ) => Promise<void>;
  recordRequest?: (request: WorkflowRequestUpdate) => Promise<void>;
};

type SceneStoryboardContext = {
  artStyle: string;
  artStyleLabel?: string;
  shotRange?: ShotRange;
  productionSpec: string;
  visualRules: string;
  propNames: string[];
  locale: "en" | "zh";
};

const STORYBOARD_PLANNER_VERSION = "scene-director-v10";
const TARGET_BEAT_SECONDS = 5;

export async function buildEpisodeStoryboard(
  userId: string,
  input: ScriptToStoryboardStepInput,
  hooks: ScriptToStoryboardRuntimeHooks,
) {
  await hooks.assertActive();
  const [episode, clips, props, existingStoryboard] = await Promise.all([
    prisma.episode.findFirst({
      where: {
        id: input.episodeId,
        projectId: input.projectId,
        project: { userId },
      },
      select: {
        novelText: true,
        project: { select: { config: { select: { artStyle: true, videoModel: true, episodeTargetDurationSeconds: true } } } },
      },
    }),
    listProductionClips(userId, input.projectId, input.episodeId),
    listProductionProps(userId, input.projectId),
    getStoryboard(userId, input.projectId, input.episodeId),
  ]);
  if (!episode) throw new Error("STORYBOARD_EPISODE_NOT_FOUND");
  if (!clips?.length) throw new Error("STORYBOARD_SCENES_REQUIRED");
  if (!props) throw new Error("STORYBOARD_PROJECT_NOT_FOUND");

  const locale = input.locale === "en" ? "en" : "zh";
  const directives = extractProductionDirectives(episode.novelText ?? "");
  const context: SceneStoryboardContext = {
    shotRange: await projectShotRange(prisma, userId, episode.project.config?.videoModel),
    artStyleLabel: videoPromptHeading(episode.project.config?.artStyle, undefined, locale),
    artStyle: getProjectArtStylePrompt(
      episode.project.config?.artStyle,
      locale,
    ),
    productionSpec: directives.productionSpec,
    visualRules: visualOnly(directives.visualRules),
    propNames: props.map((prop) => prop.name),
    locale,
  };
  const scenes = buildDirectorScenes(clips, context.propNames);
  const basePanels =
    input.channelId && input.model
      ? []
      : buildSceneStoryboardPanels(clips, context);
  const assets =
    input.channelId && input.model
      ? await Promise.all([
          prisma.novelCharacter.findMany({
            where: {
              projectId: input.projectId,
              name: {
                in: unique(scenes.flatMap((scene) => scene.characters)),
              },
            },
            select: { name: true, visualProfileJson: true },
          }),
          prisma.novelLocation.findMany({
            where: {
              projectId: input.projectId,
              name: {
                in: unique(scenes.map((scene) => scene.heading.location)),
              },
            },
            select: { name: true, visualProfileJson: true },
          }),
          prisma.novelProp.findMany({
            where: {
              projectId: input.projectId,
              name: { in: unique(scenes.flatMap((scene) => scene.props)) },
            },
            select: { name: true, visualProfileJson: true },
          }),
        ])
      : null;
  const director =
    input.channelId && input.model
      ? await directStoryboard({
          userId,
          reviewStoryboard: input.reviewStoryboard,
          channelId: input.channelId,
          model: input.model,
          scenes,
          style: context.artStyle,
          styleLabel: context.artStyleLabel,
          shotRange: context.shotRange,
          productionSpec: context.productionSpec,
          targetDurationSeconds: episode.project.config?.episodeTargetDurationSeconds,
          visualRules: context.visualRules,
          locale,
          assets: assets
            ? {
                characters: assets[0].map(compactAsset),
                locations: assets[1].map(compactAsset),
                props: assets[2].map(compactAsset),
              }
            : { characters: [], locations: [], props: [] },
          assertActive: hooks.assertActive,
          persistArtifact: hooks.persistArtifact,
          loadArtifact: hooks.loadArtifact,
          recordRequest: hooks.recordRequest,
        })
      : null;
  const panels = director
    ? director.panels.map((panel) => ({
        ...panel,
        worldContext: {
          ...panel.worldContext,
          productionSpec: context.productionSpec,
          visualRules: context.visualRules,
          shotIntent: {
            primaryVisibleEvent: panel.description,
            endBeat: panel.endState.body,
          },
        },
      }))
    : basePanels;
  const sourceHash = sha256(
    JSON.stringify({
      clips: clips.map((clip) => ({
        id: clip.id,
        screenplay: clip.screenplay,
      })),
      artStyle: context.artStyle,
      shotRange: context.shotRange,
      productionSpec: context.productionSpec,
      targetDurationSeconds: episode.project.config?.episodeTargetDurationSeconds,
      visualRules: context.visualRules,
      plannerVersion: STORYBOARD_PLANNER_VERSION,
      reviewStoryboard: input.reviewStoryboard === true,
      directorModel: input.model ?? null,
      directorChannel: input.channelId ?? null,
      directorAssets: assets,
      directorTemplates: director
        ? [
            "storyboard-generation",
            "storyboard-review",
            "storyboard-repair",
          ].map((task) =>
            sha256(
              readProductionTemplate(
                task as
                  | "storyboard-generation"
                  | "storyboard-review"
                  | "storyboard-repair",
              ),
            ),
          )
        : [],
    }),
  );

  await hooks.assertActive();
  const [currentClips, currentEpisode, currentStoryboard] = await Promise.all([
    listProductionClips(userId, input.projectId, input.episodeId),
    prisma.episode.findFirst({
      where: {
        id: input.episodeId,
        projectId: input.projectId,
        project: { userId },
      },
      select: {
        novelText: true,
        project: { select: { config: { select: { artStyle: true, videoModel: true, episodeTargetDurationSeconds: true } } } },
      },
    }),
    getStoryboard(userId, input.projectId, input.episodeId),
  ]);
  if (
    !currentEpisode ||
    JSON.stringify(
      currentClips?.map((clip) => ({
        id: clip.id,
        screenplay: clip.screenplay,
      })),
    ) !==
      JSON.stringify(
        clips.map((clip) => ({ id: clip.id, screenplay: clip.screenplay })),
      ) ||
    currentEpisode.novelText !== episode.novelText ||
    currentEpisode.project.config?.artStyle !== episode.project.config?.artStyle ||
    currentEpisode.project.config?.videoModel !== episode.project.config?.videoModel ||
    currentEpisode.project.config?.episodeTargetDurationSeconds !== episode.project.config?.episodeTargetDurationSeconds
  )
    throw new Error("生成期间剧本、画风或视频设置已修改，已完成草稿保留，请重新生成分镜");
  if (currentStoryboard?.version !== existingStoryboard?.version)
    throw new Error("生成期间分镜已修改，已完成草稿保留，请重新加载后处理");
  let elapsed = 0;
  const storyboard = await saveStoryboard(
    userId,
    input.projectId,
    input.episodeId,
    {
      expectedVersion: existingStoryboard?.version ?? null,
      archivePrevious: true,
      status:
        director && !director.approved ? "director_review_required" : "ready",
      sourceHash,
      preserveImagePrompts:
        !director && existingStoryboard?.sourceHash === sourceHash,
      panels: panels.map(panel => {
        const srtStart = elapsed;
        elapsed += panel.durationSeconds;
        return { ...panel, srtStart, srtEnd: elapsed };
      }),
    },
  );
  if (!storyboard) throw new Error("STORYBOARD_PERSIST_FAILED");

  const voiceLineCount = await syncScreenplayVoiceLines(
    input.episodeId,
    clips,
    storyboard.panels,
  );

  await Promise.all(
    clips.map((clip) =>
      prisma.storyClip.update({
        where: { id: clip.id },
        data: {
          status: "storyboard_ready",
          shotCount: panels.filter((panel) => panel.clipId === clip.id).length,
        },
      }),
    ),
  );
  const artifact = {
    source: director ? "storyboard-director" : "local-production-script",
    directorReviews: director?.reviews ?? [],
    clipCount: clips.length,
    sceneCount: scenes.length,
    storyboardId: storyboard.id,
    sourceHash,
    voiceLineCount,
  };
  await hooks.persistArtifact("storyboard.scenes", input.episodeId, artifact);

  return {
    ...artifact,
    panelCount: storyboard.panels.length,
    promptTraces: director?.traces ?? [],
  };
}

function compactAsset(asset: { name: string; visualProfileJson: unknown }) {
  let value = asset.visualProfileJson;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      value = null;
    }
  }
  return {
    name: asset.name,
    visualSpec: compileAssetVisualProfile(parseAssetVisualProfile(value)),
  };
}

type StoryboardVoicePanel = {
  id: string;
  worldContext?: Record<string, unknown>;
  clipId: string | null;
  panelIndex: number;
  sceneNumber: number | null;
  speakingCharacter?: string | null;
  lipSyncText?: string | null;
  voiceoverText?: string | null;
  actingNotes?: Record<string, unknown>;
};

type ScreenplayVoiceLine = {
  lineIndex: number;
  speaker: string;
  content: string;
  delivery: "dialogue" | "inner_monologue" | "voiceover";
  emotionPrompt: string | null;
  emotionStrength: number;
  matchedPanelId: string;
};

export function buildScreenplayVoiceLines(
  clips: ProductionClip[],
  panels: StoryboardVoicePanel[],
) {
  const lines: ScreenplayVoiceLine[] = [];
  let sceneNumber = 0;

  for (const clip of clips) {
    const screenplay = parseScreenplay(clip);
    const performed = directorVoiceSegments(clip.id, screenplay, panels.filter(panel => panel.clipId === clip.id));
    if (performed) {
      for (const { panel, speaker, content, delivery, emotionPrompt, emotionStrength } of performed)
        lines.push({ lineIndex: lines.length, speaker, content, delivery, emotionPrompt, emotionStrength, matchedPanelId: panel.id });
      sceneNumber += screenplay.scenes.length;
      continue;
    }
    for (const scene of screenplay.scenes) {
      const scenePanels = panels
        .filter(
          (panel) =>
            panel.clipId === clip.id && panel.sceneNumber === sceneNumber,
        )
        .sort((left, right) => left.panelIndex - right.panelIndex);
      sceneNumber += 1;
      if (!scenePanels.length) continue;

      const actionCount = scene.content.filter(
        (content) => content.type === "action",
      ).length;
      let completedActions = 0;
      for (const [contentIndex, content] of scene.content.entries()) {
        if (content.type === "action") {
          completedActions += 1;
          continue;
        }
        const speaker =
          content.type === "dialogue"
            ? content.character
            : (content.character ?? "旁白");
        const delivery =
          content.type === "dialogue"
            ? ("dialogue" as const)
            : content.character
              ? ("inner_monologue" as const)
              : ("voiceover" as const);
        const spokenContent =
          content.type === "dialogue" ? content.lines : content.text;
        const performed = performedVoiceSegments(
          content.type,
          speaker,
          spokenContent,
          scenePanels.filter((panel) => {
            const source = panel.actingNotes?.sourceSpeech;
            return (
              !source ||
              typeof source !== "object" ||
              (source as Record<string, unknown>).contentIndex === contentIndex
            );
          }),
        );
        const fallbackPanel =
          scenePanels[
            actionCount
              ? Math.round(
                  (completedActions / actionCount) * (scenePanels.length - 1),
                )
              : Math.floor((scenePanels.length - 1) / 2)
          ];
        const segments = performed.length
          ? performed
          : [{ content: spokenContent, panel: fallbackPanel }];
        for (const segment of segments) {
          lines.push({
            lineIndex: lines.length,
            speaker,
            content: segment.content,
            delivery,
            emotionPrompt:
              content.type === "dialogue"
                ? (content.parenthetical ?? null)
                : null,
            emotionStrength: 0.5,
            matchedPanelId: segment.panel.id,
          });
        }
      }
    }
  }
  return lines;
}

function performedVoiceSegments(
  type: "dialogue" | "voiceover",
  speaker: string,
  content: string,
  panels: StoryboardVoicePanel[],
) {
  let consumed = "";
  const segments: Array<{ content: string; panel: StoryboardVoicePanel }> = [];
  for (const panel of panels) {
    const value =
      type === "dialogue"
        ? panel.speakingCharacter === speaker
          ? panel.lipSyncText
          : null
        : panel.voiceoverText;
    if (!value || !content.startsWith(consumed + value)) continue;
    consumed += value;
    segments.push({ content: value, panel });
    if (consumed === content) return segments;
  }
  return [];
}

async function syncScreenplayVoiceLines(
  episodeId: string,
  clips: ProductionClip[],
  panels: StoryboardVoicePanel[],
) {
  const lines = buildScreenplayVoiceLines(clips, panels);
  await reconcileEpisodeVoiceLines(episodeId, lines);
  return lines.length;
}

export function buildSceneStoryboardPanels(
  clips: ProductionClip[],
  context: SceneStoryboardContext,
) {
  let panelIndex = 0;
  let sceneNumber = 0;
  return clips.flatMap((clip) => {
    const screenplay = parseScreenplay(clip);
    const sourceScenes = parseApprovedScreenplay(clip.content);
    let clipPanelIndex = 0;
    return screenplay.scenes.flatMap((scene, screenplaySceneIndex) => {
      const sourceScene = sourceScenes[screenplaySceneIndex] ?? sourceScenes[0];
      const action = scene.content
        .filter((item) => item.type === "action")
        .map((item) => item.text.trim())
        .filter(Boolean)
        .join("\n");
      const visibleProps = (text: string) => resolveShotProps({
        names: context.propNames, sceneProps: clip.props,
        text: text.replaceAll(scene.heading.location, " "),
      });
      const characters = unique([
        ...scene.characters,
        ...scene.content.flatMap((item) =>
          item.type === "dialogue" && item.character ? [item.character] : [],
        ),
      ]);
      const camera =
        sourceScene?.camera || cameraFromDescription(scene.description);
      const groups = buildLocalShotGroups({
        scene,
        sceneId: `${clip.id}:${screenplaySceneIndex}`,
        seconds: sourceScene?.durationSeconds ?? 8,
        camera,
        characters,
        props: visibleProps(action),
        locale: context.locale,
        range: context.shotRange ?? defaultShotRange,
      });
      const vfxCues = collectVfxCues(scene, sourceScene?.visualEffects ?? "");
      const sfxCues = collectSfxCues(scene, sourceScene?.sound ?? "");
      const currentSceneNumber = sceneNumber++;
      let startState = buildInitialState({
        action: groups[0].units[0].action,
        characters,
        locale: context.locale,
        location: scene.heading.location,
        props: visibleProps(groups[0].units[0].action),
      });

      return groups.map(({ units, duration: durationSeconds }, beatIndex) => {
        const dialogueLedger = joinSpeechFragments(units.flatMap(unit => unit.turn ? [unit.turn] : []));
        const spoken = dialogueLedger.filter(turn => turn.delivery === "dialogue");
        const speakers = unique(spoken.map(turn => turn.speaker));
        const speakingCharacter = speakers.length === 1 ? speakers[0] : null;
        const voiceoverText = dialogueLedger.filter(turn => turn.delivery !== "dialogue")
          .map(turn => turn.content).join("\n");
        const motionBeats = timeMotionBeats(units, durationSeconds);
        const beatAction = units.map(unit => unit.action).join(context.locale === "en" ? " " : "");
        const beatCamera = unique(units.map(unit => unit.camera)).join(context.locale === "en" ? ". " : "。");
        const props = visibleProps(units.flatMap(unit => [unit.action, unit.camera]).join("\n"));
        const endState = buildEndState(units.at(-1)!.action, context.locale);
        const assignedVfx = cuesForBeat(vfxCues, beatIndex, groups.length);
        const assignedSfx = cuesForBeat(sfxCues, beatIndex, groups.length);
        const globalIndex = panelIndex++;
        const currentClipPanelIndex = clipPanelIndex++;
        const imagePrompt = [
          context.artStyle,
          scene.heading.time,
          beatIndex ? scene.heading.location : "",
          startingFraming(units[0].camera, context.locale),
          stateBody(startState),
        ].filter(Boolean).join(context.locale === "en" ? ", " : "，");
        const videoPrompt = initialVideoPrompt({
          locale: context.locale,
          durationSeconds,
          heading: [context.artStyleLabel ?? context.artStyle, scene.heading.location, scene.heading.time],
          beats: motionBeats,
          effects: assignedVfx.map(cue => cue.description),
        });
        const panel = {
          clipId: clip.id,
          clipPanelIndex: currentClipPanelIndex,
          panelIndex: globalIndex,
          sceneNumber: currentSceneNumber,
          shotType: inferShotType(camera, characters.length),
          cameraMove: beatCamera,
          description: beatAction,
          locationName: scene.heading.location,
          characters,
          props,
          imagePrompt,
          videoPrompt,
          durationSeconds,
          subtitleText: dialogueLedger.map(turn => `${turn.speaker}：${turn.content}`).join("\n") || null,
          speakingCharacter,
          lipSyncText: speakingCharacter ? spoken.map(turn => turn.content).join("\n") : null,
          voiceoverText: voiceoverText || null,
          startState,
          endState,
          motionBeats,
          worldContext: {
            dialogueLedger,
            imageReferenceSlots: buildSceneReferenceSlots({ characters, props, location: scene.heading.location }),
            productionSpec: context.productionSpec,
            visualRules: context.visualRules,
            shotIntent: {
              audienceTakeaway: beatAction,
              primaryVisibleEvent: beatAction,
              endBeat: stateBody(endState),
            },
            constraints: {
              mustHold: [continuityConstraint(context.locale)],
              changesHere: [beatAction],
              mustNotAppear: [futureActionConstraint(context.locale)],
            },
          },
          vfxCues: assignedVfx.map((cue) => ({
            atSecond: Math.max(
              0,
              Math.min(durationSeconds - 1, Math.floor(durationSeconds / 2)),
            ),
            phase: cue.phase,
            category: cue.category,
            description: cue.description,
            evidence: [cue.description],
          })),
          sfxCues: assignedSfx.map((cue) => ({
            startSecond: 0,
            endSecond: durationSeconds,
            type: cue.type,
            description: cue.description,
            evidence: [cue.description],
          })),
          actingNotes: {},
          photographyRules: beatCamera,
          phase: "scene",
          status: "ready",
          linkedToNextPanel: beatIndex < groups.length - 1,
          sourceEvidence: action ? [action] : [],
        };
        startState = endState;
        return panel;
      });
    });
  });
}

type LocalTurn = {
  sourceId: string;
  contentIndex: number;
  speaker: string;
  content: string;
  delivery: "dialogue" | "voiceover" | "inner_monologue";
};

function buildLocalShotGroups(input: {
  scene: Screenplay["scenes"][number];
  sceneId: string;
  seconds: number;
  camera: string;
  characters: string[];
  props: string[];
  locale: "zh" | "en";
  range: ShotRange;
}) {
  const { scene, sceneId, seconds, camera, characters, props, locale, range } = input;
  const directions = scene.content.map(item => item.type === "action" ? separateDirection(item.text) : null);
  const actionCount = directions.filter(cue => cue?.action).length;
  const units: Array<{ action: string; turn?: LocalTurn; lens?: string }> = [];
  let pending = "";
  const en = locale === "en";
  for (const [contentIndex, item] of scene.content.entries()) {
    if (item.type === "action") {
      const cue = directions[contentIndex]!;
      pending = separateDirection("", [pending, cue.camera].filter(Boolean).join(", ")).camera;
      if (!cue.action) continue;
      const beats = buildSemanticBeats(
        cue.action, seconds / actionCount, locale, characters, props, range.maxDurationSeconds,
      );
      units.push(...beats.map(action => ({ action, lens: pending })));
      pending = "";
      continue;
    }
    const turn: LocalTurn = {
      sourceId: `${sceneId}:${contentIndex}`,
      contentIndex,
      content: item.type === "dialogue" ? item.lines : item.text,
      speaker: item.character ?? (en ? "Narrator" : "旁白"),
      delivery: item.type === "dialogue" ? "dialogue" : item.character ? "inner_monologue" : "voiceover",
    };
    const fragments = splitTurn(turn, Math.max(1, range.maxDurationSeconds - 2));
    for (const fragment of fragments) {
      const last = units.at(-1);
      if (last && !last.turn && !pending) {
        last.turn = fragment;
        continue;
      }
      const action = fragment.delivery === "dialogue"
        ? (en ? `${turn.speaker} speaks.` : `${turn.speaker}开口。`)
        : (en ? `Hold on ${scene.heading.location}.` : `画面停留在${scene.heading.location}。`);
      units.push({ action, turn: fragment, lens: pending });
      pending = "";
    }
  }
  if (!units.length) throw new Error(en ? "Add visible action to the scene." : "请在本场补充可见动作或环境变化。");
  if (pending) {
    const last = units.at(-1)!;
    last.lens = separateDirection("", [last.lens, pending].filter(Boolean).join(", ")).camera;
  }

  // Each source line stays with its pictured action through grouping and voice reconciliation.
  const spoken = units.reduce((total, unit) => total + speechSeconds(unit.turn?.content ?? ""), 0);
  const desired = Math.max(Math.min(Math.round(seconds), units.length * TARGET_BEAT_SECONDS),
    spoken ? Math.ceil(spoken) + 2 : 1);
  const timed = units.map(({ action, turn, lens }, index) => {
    const planned = lens || cameraForBeat(camera, index, units.length, locale);
    return {
      action,
      turn,
      camera: turn?.delivery === "dialogue" ? speakingCamera(planned, turn.speaker, locale) : planned,
      startSecond: index * desired / units.length,
      endSecond: (index + 1) * desired / units.length,
    };
  });
  return groupShotUnits(timed, range, desired);
}

export function extractProductionDirectives(sourceText: string) {
  return {
    productionSpec: readLabeledValue(sourceText, [
      "成片规格",
      "production specification",
      "production spec",
    ]),
    visualRules: readLabeledValue(sourceText, [
      "全局视听规则",
      "全局视觉规则",
      "global audiovisual rules",
      "global visual rules",
    ]),
  };
}

type VfxCue = {
  phase: ActionPhase;
  category: VfxCueCategory;
  description: string;
};

type SfxCue = {
  phase: ActionPhase;
  type: SfxCueType;
  description: string;
};

function buildSemanticBeats(
  action: string,
  requestedDurationSeconds: number,
  locale: "en" | "zh",
  characters: string[],
  props: string[],
  maximum: number,
) {
  const units = anchorImplicitSubjects(
    semanticUnits(action),
    characters,
    props,
    locale,
  );
  if (!units.length)
    return [
      locale === "en" ? "Hold the current visual state." : "保持当前画面状态。",
    ];
  const normalizedDuration = Math.max(1, Math.round(requestedDurationSeconds));
  const desiredCount = Math.max(
    1,
    Math.min(
      units.length,
      Math.ceil(normalizedDuration / Math.min(TARGET_BEAT_SECONDS, maximum)),
      Math.max(1, Math.floor(normalizedDuration / Math.min(2, maximum))),
    ),
  );
  const separator = locale === "en" ? ", " : "，";
  const terminal = locale === "en" ? "." : "。";
  return distributeUnits(units, desiredCount).map(
    (group) =>
      `${group.join(separator).replace(/[，,。！？!?；;]+$/u, "")}${terminal}`,
  );
}

function semanticUnits(value: string) {
  return (value.match(/[^，,。！？!?；;\n]+[，,。！？!?；;]?/gu) ?? [])
    .map((item) => item.trim().replace(/[，,。！？!?；;]+$/u, ""))
    .filter(Boolean);
}

function anchorImplicitSubjects(
  units: string[],
  characters: string[],
  props: string[],
  locale: "en" | "zh",
) {
  let activeCharacter = characters.length === 1 ? characters[0] : "";
  return units.map((unit) => {
    const explicitCharacter = characters.find((name) => unit.includes(name));
    if (explicitCharacter) {
      activeCharacter = explicitCharacter;
      return unit;
    }
    if (!activeCharacter || resolveShotProps({ names: props, sceneProps: props, text: unit }).length)
      return unit;
    if (locale === "en")
      return /^(?:he|she|they)\b/iu.test(unit)
        ? unit.replace(/^(?:he|she|they)\b/iu, activeCharacter)
        : unit;
    return /^(?:他|她|他们|她们|其)/u.test(unit)
      ? unit.replace(/^(?:他|她|他们|她们|其)/u, activeCharacter)
      : needsChineseSubject(unit)
        ? `${activeCharacter}${unit}`
        : unit;
  });
}

function needsChineseSubject(value: string) {
  return /^(?:猛然|突然|随即|立刻|缓缓|慢慢|迅速|继续|开始|再次|咬|抬|转|看|望|握|抓|举|推|拉|冲|跃|退|站|坐|跪|挥|挡|劈|刺|踢|出拳|发力|收势|停下)/u.test(
    value,
  );
}

function distributeUnits<T>(units: T[], count: number) {
  const result: T[][] = [];
  let cursor = 0;
  for (let index = 0; index < count; index += 1) {
    const remainingGroups = count - index;
    const remainingUnits = units.length - cursor;
    const take = Math.max(1, Math.ceil(remainingUnits / remainingGroups));
    result.push(units.slice(cursor, cursor + take));
    cursor += take;
  }
  return result;
}

function buildInitialState(input: {
  action: string;
  characters: string[];
  locale: "en" | "zh";
  location: string;
  props: string[];
}) {
  const subject = input.characters.length
    ? input.characters.join(input.locale === "en" ? ", " : "、")
    : input.locale === "en"
      ? "The visible subjects"
      : "画面主体";
  const propState = input.props.length
    ? input.locale === "en"
      ? `${input.props.join(", ")} remain in their pre-action positions`
      : `${input.props.join("、")}保持在动作开始前的位置`
    : input.locale === "en"
      ? "all visible objects remain in place"
      : "画面内物件保持原位";
  const interaction = initialPropInteraction(input);
  return {
    body:
      input.locale === "en"
        ? `${subject} at ${input.location}${interaction.body}.`
        : `${subject}位于${input.location}${interaction.body}。`,
    hands:
      interaction.hands ||
      (input.locale === "en"
        ? "Keep the pre-action hand position."
        : "保持动作前的手部位置。"),
    gaze:
      input.locale === "en"
        ? "Keep the established gaze direction."
        : "保持既定视线方向。",
    screenDirection:
      input.locale === "en"
        ? "Keep the approved screen direction."
        : "保持已批准的画面朝向。",
    props: interaction.props || propState,
  };
}

function initialPropInteraction(input: {
  action: string;
  locale: "en" | "zh";
  props: string[];
}) {
  const action = input.action.trim();
  const interactingProps = input.props;
  const usesHands =
    /(?:握|抓|拿|拾|捡|举|抬|推|拉|按|触|扶|扛|抱|持|hold|grip|grab|pick|lift|raise|push|pull|press|touch|carry)/iu.test(
      action,
    );
  if (!interactingProps.length || !usesHands)
    return { body: "", hands: "", props: "" };
  const names = interactingProps.join(input.locale === "en" ? ", " : "、");
  return input.locale === "en"
    ? {
        body: `, hands poised just above ${names}`,
        hands: `Both hands are a few centimeters from the load-bearing contact points of ${names}, ready to begin the action but not yet completing it.`,
        props: `${names} stay directly in front of and within reach of the character, never behind them, off-screen, or in the distant background.`,
      }
    : {
        body: `，双手悬在面前的${names}上方`,
        hands: `双手距${names}受力接触点仅数厘米，已经做好发力准备但尚未完成本镜动作。`,
        props: `${names}必须位于角色正前方近处且触手可及，不得放在人物身后、画外或远景。`,
      };
}

function buildEndState(action: string, locale: "en" | "zh") {
  const cleaned = action.replace(/[。.!]+$/u, "");
  return {
    body:
      locale === "en"
        ? `${cleaned}.`
        : `${cleaned}。`,
    hands:
      locale === "en"
        ? "Hands settle at the completed action position."
        : "手部停在本次动作完成的位置。",
    gaze:
      locale === "en"
        ? "Gaze settles with the completed action."
        : "视线随本次动作结束后稳定。",
    screenDirection:
      locale === "en"
        ? "Keep the approved screen direction."
        : "保持已批准的画面朝向。",
    props:
      locale === "en"
        ? "Props settle at the completed action position."
        : "道具停在本次动作完成的位置。",
  };
}

function stateBody(state: Record<string, unknown>) {
  return typeof state.body === "string" ? state.body : "";
}

function collectVfxCues(scene: Screenplay["scenes"][number], fallback: string) {
  return uniqueCues<VfxCue>([
    ...(fallback
      ? [
          {
            phase: "release" as const,
            category: "environment_interaction" as const,
            description: fallback,
          },
        ]
      : []),
    ...scene.content.flatMap((item) =>
      item.type === "action" ? (item.actionDesign?.vfxPlan ?? []) : [],
    ),
  ]);
}

function collectSfxCues(scene: Screenplay["scenes"][number], fallback: string) {
  return uniqueCues<SfxCue>([
    ...(fallback
      ? [
          {
            phase: "release" as const,
            type: "environment" as const,
            description: fallback,
          },
        ]
      : []),
    ...scene.content.flatMap((item) =>
      item.type === "action" ? (item.actionDesign?.sfxPlan ?? []) : [],
    ),
  ]);
}

function uniqueCues<T extends { description: string }>(cues: T[]) {
  const seen = new Set<string>();
  return cues.filter((cue) => {
    const description = cue.description.trim();
    if (!description || seen.has(description)) return false;
    seen.add(description);
    return true;
  });
}

function cuesForBeat<T extends { phase: ActionPhase }>(
  cues: T[],
  beatIndex: number,
  beatCount: number,
) {
  return cues.filter((cue) => cueBeatIndex(cue.phase, beatCount) === beatIndex);
}

function cueBeatIndex(phase: ActionPhase, beatCount: number) {
  const phaseIndex = [
    "anticipation",
    "charge",
    "release",
    "travel",
    "impact",
    "aftermath",
  ].indexOf(phase);
  return Math.min(beatCount - 1, Math.floor((phaseIndex * beatCount) / 6));
}

function fixedCamera(locale: "en" | "zh") {
  return locale === "en" ? "locked-off camera" : "固定机位";
}

function cameraForBeat(
  camera: string,
  beatIndex: number,
  beatCount: number,
  locale: "en" | "zh",
) {
  const normalized = camera.trim().replace(/[。.!；;]+$/u, "");
  if (!normalized) return fixedCamera(locale);
  if (beatCount <= 1 || !hasCameraMovement(normalized)) return normalized;
  if (beatIndex === Math.floor(beatCount / 2)) return normalized;
  const framing = startingFraming(normalized, locale);
  return [framing, fixedCamera(locale)]
    .filter(Boolean)
    .join(locale === "en" ? ", " : "，");
}

function speakingCamera(camera: string, speaker: string, locale: "en" | "zh") {
  return locale === "en"
    ? `${camera}, framing ${speaker}'s face`
    : `${camera}，聚焦${speaker}的脸`;
}

function hasCameraMovement(value: string) {
  return /(?:推镜|推进|拉镜|后拉|摇镜|移镜|横移|跟拍|跟镜|升降|环绕|旋转|变焦|运镜|镜头运动|dolly|zoom|pan|tilt|track|crane|orbit|camera move|push in|pull out)/iu.test(
    value,
  );
}

function continuityConstraint(locale: "en" | "zh") {
  return locale === "en"
    ? "Preserve character identity, spatial layout, prop state, light, and screen direction from the first frame."
    : "承接首帧的人物身份、空间布局、道具状态、光线和画面朝向。";
}

function futureActionConstraint(locale: "en" | "zh") {
  return locale === "en"
    ? "Any action from a later beat."
    : "任何后续镜头动作。";
}

function startingFraming(value: string, locale: "en" | "zh") {
  return value
    .split(/[，,。；;\n]/u)
    .map((part) => part.trim())
    .filter((part) => part && !hasCameraMovement(part))
    .join(locale === "en" ? ", " : "，");
}

function parseScreenplay(clip: ProductionClip): Screenplay {
  if (!clip.screenplay)
    throw new Error(`STORYBOARD_SCREENPLAY_REQUIRED:${clip.id}`);
  try {
    return screenplayConversionSchema.parse(JSON.parse(clip.screenplay));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`STORYBOARD_SCREENPLAY_INVALID:${clip.id}:${message}`);
  }
}

function readLabeledValue(sourceText: string, labels: string[]) {
  const escaped = labels.map(escapeRegExp).join("|");
  const match = sourceText.match(
    new RegExp(
      `(?:^|\\n)\\s*(?:\\*{1,2}|_{1,2})?\\s*(?:${escaped})\\s*(?:\\*{1,2}|_{1,2})?\\s*[：:]\\s*(?:\\*{1,2}|_{1,2})?\\s*([^\\n]+)`,
      "iu",
    ),
  );
  return match?.[1]?.replace(/(?:\*{1,2}|_{1,2})\s*$/u, "").trim() ?? "";
}

function visualOnly(value: string) {
  return value
    .split(/[，,。；;]/u)
    .map((part) => part.trim())
    .filter(
      (part) =>
        part &&
        !/(?:声音|音效|配乐|旁白|对白|人声|sound|audio|music|dialogue|narration)/iu.test(
          part,
        ),
    )
    .join("；");
}

function cameraFromDescription(value: string) {
  return (
    value
      .split(/\r?\n/u)
      .find((line) => /^(?:镜头表达|镜头|camera)\s*[：:]/iu.test(line.trim()))
      ?.replace(/^[^：:]+[：:]\s*/u, "")
      .trim() ?? ""
  );
}

function inferShotType(camera: string, characterCount: number) {
  const match = camera.match(
    /(?:大远景|远景|全景|中景|近景|特写|wide shot|medium shot|close-up)/iu,
  );
  return match?.[0] ?? (characterCount > 1 ? "双人中景" : "中景");
}

function unique(values: string[]) {
  const seen = new Set<string>();
  return values.filter((value) => {
    const normalized = value.trim();
    if (!normalized || seen.has(normalized)) return false;
    seen.add(normalized);
    return true;
  });
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

function sha256(value: string) {
  return createHash("sha256").update(value).digest("hex");
}
