import type { z } from "zod";
import { normalizeScriptEpisodeResponse, scriptEpisodeSchema } from "./script-scene";
import type { StoryProductionConstraints } from "./story-quality-contract";
import { episodeDurationTolerance } from "./story-episode-timing";
import { visibleCues } from "./story-direction";
import { scenePerformanceCapacity } from "./story-shot-plan";

type Scene = Record<string, unknown>;
type Script = { title: string; synopsis: string; endingHook: string; scenes: Scene[] };

const timeRange = /(?:(?:晨|早|午|晚|夜|日)(?:间|上)?|白天|黄昏|天亮|黎明|日出|日落)\s*(?:至|到|转|[-–—→~～])\s*.+|\b(?:morning|afternoon|evening|day|night|dawn|dusk)\s*(?:to|until|[-–—→])\s*\w+/iu;
const sceneSchema = scriptEpisodeSchema.shape.scenes.element;

function playableSeconds(scene: z.infer<typeof sceneSchema>) {
  return scenePerformanceCapacity(visibleCues(scene.beats, scene.action, scene.camera), scene.dialogue);
}

// Only replace the requested scene. No change of speaker, punctuation, order
// or line count is acceptable as a side effect of a timing correction.
function repartition(script: Script, patch: Script | undefined, index: number, target: number) {
  if (!patch || patch.scenes.length < 2) return script;
  const source = sceneSchema.parse(script.scenes[index]);
  const revised = sceneSchema.array().safeParse(patch.scenes);
  if (!revised.success || revised.data.some(scene => timeRange.test(scene.timeOfDay))) return script;
  // A boundary check must not move the start of the scene, erase a time
  // jump or bring in a place never mentioned in the approved material.
  if (revised.data[0].location !== source.location ||
      revised.data.some(scene => scene.location !== source.location && !source.action.includes(scene.location))) return script;
  if (source.timeOfDay && revised.data.some(scene => !scene.timeOfDay)) return script;
  if (timeRange.test(source.timeOfDay) && new Set(revised.data.map(scene => scene.timeOfDay)).size < 2) return script;
  const lines = revised.data.flatMap(scene => scene.dialogue);
  if (lines.length !== source.dialogue.length ||
      lines.some((line, i) => line.speaker !== source.dialogue[i].speaker || line.line !== source.dialogue[i].line)) return script;
  const capacity = revised.data.reduce((sum, scene) => sum + playableSeconds(scene), 0);
  if (capacity < Math.min(playableSeconds(source), target * 0.85)) return script;
  const scenes = [...script.scenes];
  scenes.splice(index, 1, ...patch.scenes);
  return { ...script, scenes: scenes.map((scene, i) => ({ ...scene, sceneNumber: i + 1 })) };
}

function asScript(value: unknown): Script | undefined {
  const script = (normalizeScriptEpisodeResponse(value) as { episode?: Script } | null)?.episode;
  return script && Array.isArray(script.scenes) && script.scenes.length ? script : undefined;
}

/** Only called for an artifact whose source, instructions and run fingerprint match. */
export function planScriptRepair(artifact: unknown, constraints: StoryProductionConstraints) {
  const script = asScript(artifact);
  if (!script) return;
  const total = constraints.sceneCount ?? script.scenes.length;
  if (total < script.scenes.length) return; // Trimming a finished sequence needs a rewrite.
  const missing: number[] = [];
  const cast = new Set<string>();
  const locations = new Set<string>();
  for (let index = 0; index < total; index++) {
    const result = scriptEpisodeSchema.shape.scenes.element.safeParse(script.scenes[index]);
    if (!result.success) {
      missing.push(index + 1);
      continue;
    }
    const scene = result.data;
    locations.add(scene.location);
    for (const name of scene.characters) cast.add(name);
    for (const line of scene.dialogue) cast.add(line.speaker);
  }
  // Do not lock in an error that can only be corrected at episode level.
  if (!missing.length || missing.length === total ||
      (constraints.characterCount && cast.size > constraints.characterCount) ||
      (constraints.locationCount && locations.size > constraints.locationCount)) return;

  const context = script.scenes.map((scene, index) => ({
    sceneNumber: index + 1,
    location: scene.location,
    characters: scene.characters,
    action: scene.action,
    dialogue: scene.dialogue,
    endState: scene.endState,
  }));
  return {
    missing, total, context,
    task(locale: "zh" | "en", seconds: number) {
      return locale === "en"
        ? `Keep the saved scenes. Return only scenes ${missing.join(", ")} in that order, ${missing.length} in total. Restore missing speakers and keep continuity. The full episode has ${total} scenes targeting ${seconds} seconds.`
        : `保留已写好的场次。按顺序只返回第 ${missing.join("、")} 场，共 ${missing.length} 场。补全缺失的对白归属，保持与前后场连贯。全集共 ${total} 场，目标 ${seconds} 秒。`;
    },
    merge(value: unknown) {
      const patch = asScript(value);
      if (!patch) return undefined;
      // Some models repeat the whole episode, especially on a correction attempt.
      // Consume only the requested positions and never replace earlier valid scenes.
      const full = patch.scenes.length === total;
      if (!full && patch.scenes.length > missing.length) return undefined;
      const scenes = [...script.scenes];
      for (const [offset, number] of missing.entries()) {
        const replacement = patch.scenes[full ? number - 1 : offset];
        if (replacement) scenes[number - 1] = replacement;
      }
      return {
        title: script.title || patch.title,
        synopsis: patch.synopsis || script.synopsis,
        endingHook: patch.endingHook || script.endingHook,
        scenes,
      };
    },
  };
}

/** The UI can read this fallback, but only the schema-checked result may be adopted. */
export function trackScriptDraft(repair?: ReturnType<typeof planScriptRepair>, title = "") {
  let draft: Script | undefined;
  let savedCount = -1;
  let capacity: number[] = [];
  let expand: number[] = [];
  let expanding = false;
  let boundary: { index: number; seconds: number } | undefined;
  let reviewingBoundary = false;
  return {
    normalize(value: unknown) {
      if (reviewingBoundary && boundary && draft) {
        draft = repartition(draft, asScript(value), boundary.index, boundary.seconds);
        return { episode: draft, firstEpisode: draft };
      }
      // Enrichment owns the beat list only. A rewritten line, location, or
      // ending from this correction cannot replace the validated script.
      if (expanding && draft) {
        const patch = asScript(value);
        const full = patch?.scenes.length === draft.scenes.length;
        if (full || patch?.scenes.length === expand.length) {
          const scenes = [...draft.scenes];
          for (const [offset, number] of expand.entries()) {
            const index = number - 1;
            const update = patch!.scenes[full ? index : offset];
            const beats = update.beats;
            if (!Array.isArray(beats) || !beats.length || (update.location && update.location !== scenes[index].location)) continue;
            const parsed = scriptEpisodeSchema.shape.scenes.element.safeParse({ ...scenes[index], beats });
            if (!parsed.success) continue;
            if (playableSeconds(parsed.data) > capacity[index]) scenes[index] = { ...scenes[index], beats };
          }
          draft = { ...draft, scenes };
        }
        return { episode: draft, firstEpisode: draft };
      }
      const script = repair ? repair.merge(value) : asScript(value);
      if (!script) return {};
      script.title ||= title;
      const parsed = script.scenes.map(scene => scriptEpisodeSchema.shape.scenes.element.safeParse(scene));
      const validCount = parsed.filter(scene => scene.success).length;
      capacity = parsed.flatMap(({ data }) => data ? [playableSeconds(data)] : []);
      if (validCount > savedCount || (validCount === savedCount && script.scenes.length >= (draft?.scenes.length ?? 0))) {
        draft = {
          ...script,
          scenes: script.scenes.map((scene, index) => ({
            ...scene, sceneNumber: index + 1,
            heading: [scene.location, scene.timeOfDay].filter(Boolean).join("·"),
          })),
        };
        savedCount = validCount;
      }
      return { episode: script, firstEpisode: script };
    },
    // Use at most one of the configured structured corrections, only for a
    // complete, fresh response. Never retry an already paid scene for pacing.
    checkPacing(seconds: number, root: "episode" | "firstEpisode", sceneCount?: number) {
      if (repair || expanding || reviewingBoundary || !draft || capacity.length !== draft.scenes.length) return [];
      const estimates = draft.scenes.map(scene => typeof scene.durationSeconds === "number"
        ? scene.durationSeconds : seconds / capacity.length);
      const sum = estimates.reduce((n, value) => n + value, 0);
      if (!sceneCount) {
        // A cut is only a reason to review. The writer decides whether the
        // objective changed. Never force N scenes from seconds or shot count.
        const jump = draft.scenes.findIndex(scene => timeRange.test(String(scene.timeOfDay)));
        const index = jump >= 0 ? jump : draft.scenes.findIndex((scene, i) =>
          seconds * estimates[i] / sum > 60 && Array.isArray(scene.beats) &&
          scene.beats.slice(1).filter(beat => beat.cutBefore).length >= 3);
        if (index >= 0) {
          boundary = { index, seconds: Math.round(seconds * estimates[index] / sum) };
          return [{ code: "script_scene_boundary", path: root + ".scenes." + index, optionalCorrection: true,
            message: "Check for time jumps or multiple independent objectives in this scene." }];
        }
      }
      const total = capacity.reduce((sum, n) => sum + n, 0);
      if (total + episodeDurationTolerance(seconds) >= seconds) return [];
      expand = capacity.flatMap((value, i) => value < seconds * estimates[i] / sum ? [i + 1] : []);
      return [{ code: "script_action_coverage", path: root + ".scenes", optionalCorrection: true,
        message: `The visible actions and speech cover about ${total}s of ${seconds}s. Expand the physical action and reactions in scenes ${expand.join(", ")}.` }];
    },
    async prepareCorrection(options: {
      constraints: StoryProductionConstraints;
      locale: "zh" | "en";
      seconds: number;
      root: "episode" | "firstEpisode";
      checkpoint: (script: Script, missing: number[]) => Promise<void>;
    }) {
      if (!draft) return;
      if (boundary) {
        reviewingBoundary = true;
        await options.checkpoint(draft, []);
        const { index, seconds } = boundary;
        return options.locale === "en"
          ? `Check only scene ${index + 1} for scene boundaries. Return just its replacement scenes in ${options.root}.scenes, together about ${seconds}s. Separate time skips, location changes and distinct objectives even on the same set. Keep a genuinely continuous exchange together. Preserve every line and speaker verbatim and in order, locations, facts and outcome. Keep full action and reaction beats and renumber lineNumber from 1 per scene.`
          : `只复核第 ${index + 1} 场的分场。在 ${options.root}.scenes 里只交回该场拆出的完整场次，合计约 ${seconds} 秒。跨时段、转地点或已完成一件事又开始解决另一件事时分场，同地沿用原地点名。只有目标始终不变且时空连续才保留一场。逐字保留台词与说话人、原顺序、动作、事实和结局，不合并或拆开台词。每场完整写 beats 和反应，按本场重新从 1 编 lineNumber。`;
      }
      if (expand.length) {
        expanding = true;
        await options.checkpoint(draft, []);
        const ids = expand.join(", ");
        return options.locale === "en"
          ? `For a ${options.seconds}s episode the visible action is too sparse. Return only scenes ${ids} in order in ${options.root}.scenes. Expand their beats with motivated actions, physical details, reactions and consequences already supported by the story. Keep all dialogue, locations, facts and scene boundaries unchanged. Each beat needs visible action. Camera or lighting alone cannot fill time.`
          : `本集目标 ${options.seconds} 秒，现有可见动作不足。按顺序只返回第 ${ids} 场，放入 ${options.root}.scenes。保留原场次、地点、台词、事件和结局，只补全 beats，把现有剧情展开为准备、动作、发现、听者反应和结果。逐拍写出可见变化，景别和光线不能单独占时。核对每句 lineNumber 和转折 cutBefore。`;
      }
      const plan = planScriptRepair(draft, options.constraints);
      await options.checkpoint(draft, plan?.missing ?? []);
      if (!plan) return;
      repair = plan;
      const { locale, root } = options;
      return [
        plan.task(locale, options.seconds),
        locale === "en"
          ? `Return JSON only, placing the corrected scenes in ${root}.scenes. Include the episode title.`
          : `只返回 JSON，补写的场次放入 ${root}.scenes，保留本集标题。`,
      ].join("\n");
    },
    get draft() { return draft; },
  };
}
