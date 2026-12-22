import { z } from "zod";
import { parseApprovedScreenplay } from "./approved-screenplay-parser";
import { screenplayConversionSchema } from "@/lib/prompts/schemas";
import { initialVideoPrompt, restoreActionSubject } from "@/lib/production/initial-video-prompt";
import { visualVideoPrompt } from "@/lib/media/director-prompt-locks";
import { speechSeconds, splitTurn, type ShotRange } from "@/lib/production/story-shot-plan";
import { resolveShotProps } from "@/lib/production/shot-asset-links";
import { buildSceneReferenceSlots } from "@/lib/production/story-scene-references";
import { dedupeFraming, separateDirection } from "@/lib/production/story-direction";
import { MAX_STORYBOARD_SHOT_SECONDS } from "./storyboard-dialogue-timing";
import { PanelProductionDesignSchema, validatePanelProductionDesign } from "@/lib/production/panel-production-design";

export type DirectorScene = ReturnType<typeof buildDirectorScenes>[number];
export function buildDirectorScenes(
  clips: Array<{ id: string; screenplay: string | null; props: string[] }>,
  propNames: string[],
) {
  let sceneNumber = 0;
  return clips.flatMap((clip) => {
    if (!clip.screenplay) throw new Error("STORYBOARD_SCREENPLAY_REQUIRED");
    const screenplay = screenplayConversionSchema.parse(
      JSON.parse(clip.screenplay),
    );
    const source = parseApprovedScreenplay(screenplay.originalText);
    return screenplay.scenes.map((scene, localIndex) => {
      const id = `${clip.id}:${localIndex}`;
      const plannedSeconds = source.length === screenplay.scenes.length
        ? source[localIndex].durationSeconds : null;
      const units = scene.content.map((item, contentIndex) => ({
        id: `${id}:${contentIndex}`,
        contentIndex,
        type: item.type,
        text: item.type === "dialogue" ? item.lines : item.text,
        speaker: item.type === "action" ? null : (item.character ?? null),
        parenthetical:
          item.type === "dialogue" ? (item.parenthetical ?? null) : null,
        actionDesign:
          item.type === "action" ? (item.actionDesign ?? null) : null,
      }));
      const action = units.filter(unit => unit.type === "action").map(unit => unit.text).join("\n");
      return {
        id,
        clipId: clip.id,
        sceneNumber: sceneNumber++,
        ...(plannedSeconds && plannedSeconds > 0 ? { plannedSeconds } : {}),
        heading: scene.heading,
        description: scene.description,
        characters: [
          ...new Set([
            ...scene.characters,
            ...units.flatMap((unit) =>
              unit.type === "dialogue" && unit.speaker ? [unit.speaker] : [],
            ),
          ]),
        ],
        props: resolveShotProps({
          names: propNames, sceneProps: clip.props, explicit: clip.props,
          text: action.replaceAll(scene.heading.location, " "),
        }),
        units,
      };
    });
  });
}

const speechFragment = z.object({ source_id: z.string().min(1), text: z.string().min(1) });

// A usable shot needs an opening pose and timed action. Extra direction can
// be supplied later in the editor, without fabricating unrelated world rules.
const design = PanelProductionDesignSchema.shape;
const shotDesignSchema = z.object({
  startState: design.startState.partial().required({ body: true }),
  motionBeats: design.motionBeats,
  photography: design.photography.partial().optional(),
  acting: design.acting.optional(),
  worldContext: design.worldContext.partial().optional(),
  vfxCues: design.vfxCues.optional(),
  sfxCues: design.sfxCues.optional(),
});

export const directorShotsSchema = z.object({
  shots: z
    .array(
      z.object({
        title: z.string().min(1),
        shot_type: z.string().min(1),
        duration_seconds: z.number().min(1).max(MAX_STORYBOARD_SHOT_SECONDS),
        source_unit_ids: z.array(z.string()).min(1),
        characters: z.array(z.string()),
        asset_names: z.array(z.string()),
        scene_description: z.string().min(1),
        action_description: z.string().min(1),
        camera_move: z.string(),
        start_state: z.string().min(1),
        end_state: z.string().min(1),
        motion_beats: z
          .array(
            z.object({
              start_second: z.number().nonnegative(),
              end_second: z.number().positive(),
              action: z.string().min(1),
              camera: z.string(),
            }),
          )
          .min(1),
        // Retain single-fragment drafts and checkpoints created before segment planning.
        speech: z.union([z.array(speechFragment), speechFragment]).nullable(),
        image_prompt: z.string().min(1),
        video_prompt: z.string().min(1),
        productionDesign: shotDesignSchema.optional(),
      }),
    )
    .min(1)
    .max(200),
});
export type DirectorShot = z.infer<typeof directorShotsSchema>["shots"][number];

function spokenFragments(shot: DirectorShot) {
  return Array.isArray(shot.speech) ? shot.speech : shot.speech ? [shot.speech] : [];
}

/** A split line may land in one shot. Preserve it verbatim without joining distinct replies. */
export function joinSpeechFragments<T extends { sourceId: string; content: string }>(lines: T[]) {
  const result: T[] = [];
  for (const line of lines) {
    const prior = result.at(-1);
    if (prior && prior.sourceId === line.sourceId) prior.content += line.content;
    else result.push({ ...line });
  }
  return result;
}

export const defaultShotRange: ShotRange = {
  minDurationSeconds: 1,
  maxDurationSeconds: MAX_STORYBOARD_SHOT_SECONDS,
};

function directorDurationSchema(range: ShotRange) {
  return range.durationOptions?.length
    ? z.literal(range.durationOptions)
    : z.number().int().min(range.minDurationSeconds).max(range.maxDurationSeconds);
}

export function directorSchemaForRange(range: ShotRange) {
  const shot = directorShotsSchema.shape.shots.element.omit({
    start_state: true,
    motion_beats: true,
  }).extend({
    duration_seconds: directorDurationSchema(range),
    productionDesign: shotDesignSchema,
  });
  return z.object({ shots: z.array(shot).min(1).max(200) });
}
export const directorShotsGenerationSchema = directorSchemaForRange(defaultShotRange);

/** Generate the production design once; materialize legacy fields for stored panels. */
export function materializeDirectorShots(
  shots: z.infer<typeof directorShotsGenerationSchema>["shots"],
): DirectorShot[] {
  return shots.map(shot => {
    const design = shot.productionDesign;
    const motionBeats = design.motionBeats.map(beat => {
      const cue = separateDirection(beat.action, beat.camera);
      return cue.action ? { ...beat, ...cue } : beat;
    });
    const body = separateDirection(design.startState.body).action || design.startState.body;
    return {
      ...shot,
      action_description: dedupeFraming(shot.action_description),
      image_prompt: dedupeFraming(shot.image_prompt),
      video_prompt: dedupeFraming(shot.video_prompt),
      start_state: body,
      productionDesign: { ...design, startState: { ...design.startState, body }, motionBeats },
      motion_beats: motionBeats.map(beat => ({
        start_second: beat.startSecond,
        end_second: beat.endSecond,
        action: beat.action,
        camera: beat.camera,
      })),
    };
  });
}

export function directorSpeechTiming(scene: DirectorScene, range = defaultShotRange) {
  const capacity = Math.max(1, range.maxDurationSeconds - 2);
  return scene.units.filter(unit => unit.type !== "action").map(unit => ({
    source_id: unit.id,
    minimum_seconds: Math.max(1, Math.ceil(speechSeconds(unit.text))),
    suggested_fragments: splitTurn({ content: unit.text }, capacity).map(({ content: text }) => ({
      text,
      minimum_seconds: Math.max(1, Math.ceil(speechSeconds(text))),
    })),
  }));
}

function explicitDirectorProps(scene: DirectorScene, shot: DirectorShot) {
  return scene.props.filter(name => shot.asset_names.includes(name) &&
    !scene.characters.includes(name) && scene.heading.location !== name);
}

function directorShotProps(scene: DirectorScene, shot: DirectorShot) {
  const pose = shot.productionDesign?.startState;
  return resolveShotProps({
    names: scene.props, sceneProps: scene.props, explicit: explicitDirectorProps(scene, shot),
    text: [
      shot.action_description, shot.camera_move, shot.start_state, pose?.hands, pose?.props, shot.end_state,
      ...shot.motion_beats.flatMap(beat => [beat.action, beat.camera]),
    ].join("\n").replaceAll(scene.heading.location, " "),
  });
}

export function validateDirectorShots(
  scene: DirectorScene,
  shots: DirectorShot[],
  suggest?: (shotIndex: number, issue: string, suggestion: string) => void,
  locale: "en" | "zh" = "zh",
  range = defaultShotRange,
) {
  const errors: string[] = [];
  const allowed = new Set([
    ...scene.characters,
    ...scene.props,
    scene.heading.location,
  ]);
  const covered = new Set<string>();
  const spoken = new Map<string, string>();
  const duration = directorDurationSchema(range);
  const choices = range.durationOptions?.length
    ? range.durationOptions.join(", ")
    : `${range.minDurationSeconds}–${range.maxDurationSeconds}`;
  let lastSpeechIndex = -1;
  let lastSourceIndex = -1;
  for (const [index, shot] of shots.entries()) {
    const label = `shots.${index}`;
    // Restored drafts use the general storage schema, so recheck the active channel here.
    if (!duration.safeParse(shot.duration_seconds).success)
      errors.push(`${label}: unsupported duration_seconds ${shot.duration_seconds}. Allowed whole seconds: ${choices}.`);
    if (shot.productionDesign) {
      errors.push(...validatePanelProductionDesign(shot.productionDesign, shot.duration_seconds, shot.characters, { allowPartialActing: true })
        .map(message => `${label}: ${message}`));
      // Persisted JSON objects may return in a different key order.
      const designed = shot.productionDesign.motionBeats;
      if (shot.productionDesign.startState.body !== shot.start_state ||
          designed.length !== shot.motion_beats.length || designed.some((beat, i) => {
            const saved = shot.motion_beats[i];
            return beat.startSecond !== saved.start_second || beat.endSecond !== saved.end_second ||
              beat.action !== saved.action || beat.camera !== saved.camera;
          })) errors.push(`${label}: productionDesign must agree with start_state and motion_beats`);
    }
    const sources = shot.source_unit_ids.map((id) =>
      scene.units.find((unit) => unit.id === id),
    );
    if (sources.some((unit) => !unit))
      errors.push(`${label}: unknown source_unit_ids`);
    const indices = sources.flatMap((unit) =>
      unit ? [unit.contentIndex] : [],
    );
    if (indices.length && Math.max(...indices) < lastSourceIndex)
      errors.push(`${label}: source chronology reversed`);
    if (indices.length)
      lastSourceIndex = Math.max(lastSourceIndex, Math.min(...indices));
    shot.source_unit_ids.forEach((id) => covered.add(id));
    if (
      shot.asset_names.some((name) => !allowed.has(name)) ||
      shot.characters.some((name) => !scene.characters.includes(name))
    )
      errors.push(`${label}: unknown asset or character`);
    const linked = directorShotProps(scene, shot);
    const promptProps = resolveShotProps({
      names: scene.props, sceneProps: scene.props,
      text: [shot.image_prompt, visualVideoPrompt(shot.video_prompt)].join("\n").replaceAll(scene.heading.location, " "),
    });
    for (const prop of promptProps) {
      if (!linked.includes(prop))
        suggest?.(index,
          locale === "zh" ? `画面提到「${prop}」，未列为道具` : `“${prop}” is mentioned but missing from props.`,
          locale === "zh" ? "如需保持外观，请补选道具参考图" : "Select a prop reference to keep its appearance consistent.");
    }
    let beatEnd = 0;
    for (const [i, beat] of shot.motion_beats.entries()) {
      if (!separateDirection(beat.action).action)
        errors.push(`${label}.productionDesign.motionBeats.${i}: camera or lighting alone cannot occupy ${beat.start_second}–${beat.end_second}s. Attach it to a visible action, reaction or environmental change and retime the beats.`);
      if (
        beat.start_second < beatEnd ||
        beat.end_second <= beat.start_second ||
        beat.end_second > shot.duration_seconds
      )
        errors.push(`${label}: invalid motion beat interval`);
      beatEnd = beat.end_second;
    }
    if (!separateDirection(shot.start_state).action || !separateDirection(shot.end_state).action)
      errors.push(`${label}: start and end states need visible poses or environmental details, not just framing.`);
    const fragments = spokenFragments(shot);
    let spokenSeconds = 0;
    for (const fragment of fragments) {
      const source = scene.units.find(
        (unit) => unit.id === fragment.source_id,
      );
      if (
        !source ||
        source.type === "action" ||
        !shot.source_unit_ids.includes(source.id)
      ) {
        errors.push(`${label}: invalid speech source`);
        continue;
      }
      if (source.contentIndex < lastSpeechIndex)
        errors.push(`${label}: dialogue order changed`);
      lastSpeechIndex = source.contentIndex;
      const value = (spoken.get(source.id) ?? "") + fragment.text;
      spoken.set(source.id, value);
      if (!source.text.startsWith(value))
        errors.push(`${label}: speech is not an exact source fragment`);
      if (
        source.type === "dialogue" &&
        source.speaker &&
        !shot.characters.includes(source.speaker)
      )
        errors.push(`${label}: speaking character must be visible`);
      spokenSeconds += speechSeconds(fragment.text);
    }
    const minimum = Math.ceil(spokenSeconds - 1e-6);
    if (minimum > shot.duration_seconds)
      errors.push(`${label}: ordered speech needs at least ${minimum}s, declared ${shot.duration_seconds}s. Split at a reply or an exact phrase boundary, or extend the segment and its motion beats. Allowed whole seconds: ${choices}.`);
    const previous = shots[index - 1];
    if (
      previous &&
      previous.action_description === shot.action_description &&
      previous.image_prompt === shot.image_prompt &&
      !fragments.length
    )
      suggest?.(index,
        locale === "zh" ? "与上一段画面和动作相同" : "The previous segment uses the same action and frame.",
        locale === "zh" ? "检查是否需要删去重复段落或调整取景" : "Check the duplicate or change the framing.");
  }
  for (const unit of scene.units) {
    if (!covered.has(unit.id)) errors.push(`missing source unit ${unit.id}`);
    if (unit.type !== "action" && spoken.get(unit.id) !== unit.text)
      errors.push(`speech must exactly cover ${unit.id}: ${unit.text}`);
  }
  return errors;
}

export function directorScenePanels(
  scene: DirectorScene,
  shots: DirectorShot[],
  locale: "zh" | "en",
  style?: string,
) {
  const cueShot = (unitId: string, phase: string) => {
    const indices = shots.flatMap((shot, index) =>
      shot.source_unit_ids.includes(unitId) ? [index] : [],
    );
    const phaseIndex = Math.max(
      0,
      [
        "anticipation",
        "charge",
        "release",
        "travel",
        "impact",
        "aftermath",
      ].indexOf(phase),
    );
    return indices[
      Math.min(
        indices.length - 1,
        Math.floor((phaseIndex * indices.length) / 6),
      )
    ];
  };
  return shots.map((shot, localIndex) => {
    const dialogueLedger = joinSpeechFragments(spokenFragments(shot).map((fragment) => {
      const unit = scene.units.find((item) => item.id === fragment.source_id)!;
      return {
        sourceId: unit.id,
        contentIndex: unit.contentIndex,
        speaker: unit.speaker ?? (locale === "zh" ? "旁白" : "Narrator"),
        content: fragment.text,
        delivery: unit.type === "dialogue" ? "dialogue" : unit.speaker ? "inner_monologue" : "voiceover",
      };
    }));
    const dialogue = dialogueLedger.filter(line => line.delivery === "dialogue");
    const speakers = new Set(dialogue.map(line => line.speaker));
    const speakingCharacter = speakers.size === 1 ? dialogue[0].speaker : null;
    const voiceoverText = dialogueLedger.filter(line => line.delivery !== "dialogue").map(line => line.content).join("\n") || null;
    const motionBeats = shot.motion_beats.map(beat => ({
      startSecond: beat.start_second,
      endSecond: beat.end_second,
      action: beat.action,
      camera: beat.camera,
    }));
    const props = directorShotProps(scene, shot);
    const explicitShotProps = explicitDirectorProps(scene, shot);
    return {
      previewId: `${scene.id}:shot:${localIndex}`,
      sceneId: scene.id,
      localIndex,
      clipId: scene.clipId,
      clipPanelIndex: localIndex,
      panelIndex: localIndex,
      sceneNumber: scene.sceneNumber,
      shotType: shot.shot_type,
      cameraMove: shot.camera_move,
      description: shot.action_description,
      locationName: scene.heading.location,
      characters: shot.characters,
      props,
      imagePrompt: shot.image_prompt.trim(),
      videoPrompt: initialVideoPrompt({
        locale,
        durationSeconds: shot.duration_seconds,
        heading: [style, scene.heading.location, shot.productionDesign?.photography?.lighting],
        narrative: visualVideoPrompt(shot.video_prompt) || shot.action_description,
        beats: motionBeats.map(beat => ({
          ...beat,
          camera: beat.camera || shot.shot_type,
          action: restoreActionSubject(visualVideoPrompt(beat.action), shot.characters, shot.action_description),
        })),
      }),
      durationSeconds: shot.duration_seconds,
      subtitleText: dialogueLedger.map(line => `${line.speaker}：${line.content}`).join("\n") || null,
      speakingCharacter,
      lipSyncText: speakingCharacter ? dialogue.map(line => line.content).join("\n") : null,
      voiceoverText,
      startState: shot.productionDesign?.startState ?? { body: shot.start_state },
      endState: { body: shot.end_state },
      motionBeats,
      actingNotes: {
        title: shot.title,
        sourceSceneId: scene.id,
        sourceUnitIds: shot.source_unit_ids,
        sourceSpeech: dialogueLedger.length === 1
          ? { contentIndex: dialogueLedger[0].contentIndex, sourceId: dialogueLedger[0].sourceId }
          : null,
        characters: shot.characters.map((name) =>
          shot.productionDesign?.acting?.find(actor => actor.name === name) ??
          { name, emotion: "", expression: "", action: "" }),
      },
      photographyRules: JSON.stringify({
        camera: shot.camera_move,
        composition: shot.shot_type,
        cameraPosition: shot.scene_description,
        ...shot.productionDesign?.photography,
      }),
      phase: "scene",
      status: "ready",
      worldContext: {
        ...shot.productionDesign?.worldContext,
        dialogueLedger,
        ...(explicitShotProps.length ? { explicitShotProps } : {}),
        imageReferenceSlots: buildSceneReferenceSlots({ characters: shot.characters, props, location: scene.heading.location }),
      },
      linkedToNextPanel: localIndex < shots.length - 1,
      vfxCues: shot.productionDesign?.vfxCues ?? scene.units.flatMap((unit) =>
        (unit.actionDesign?.vfxPlan ?? [])
          .filter((cue) => cueShot(unit.id, cue.phase) === localIndex)
          .map((cue) => ({
            ...cue,
            atSecond: Math.max(0, shot.duration_seconds / 2),
            evidence: [unit.text],
          })),
      ),
      sfxCues: shot.productionDesign?.sfxCues ?? scene.units.flatMap((unit) =>
        (unit.actionDesign?.sfxPlan ?? [])
          .filter((cue) => cueShot(unit.id, cue.phase) === localIndex)
          .map((cue) => ({
            ...cue,
            startSecond: 0,
            endSecond: shot.duration_seconds,
            evidence: [unit.text],
          })),
      ),
      sourceEvidence: scene.units
        .filter((unit) => shot.source_unit_ids.includes(unit.id))
        .map((unit) => unit.text),
    };
  });
}
