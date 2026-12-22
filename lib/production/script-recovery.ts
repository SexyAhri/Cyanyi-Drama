import { normalizeScriptEpisodeResponse, scriptEpisodeSchema } from "./script-scene";
import type { StoryProductionConstraints } from "./story-quality-contract";

type Scene = Record<string, unknown>;
type Script = { title: string; synopsis: string; endingHook: string; scenes: Scene[] };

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
  return {
    normalize(value: unknown) {
      const script = repair ? repair.merge(value) : asScript(value);
      if (!script) return {};
      script.title ||= title;
      const validCount = script.scenes.filter(scene =>
        scriptEpisodeSchema.shape.scenes.element.safeParse(scene).success).length;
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
    async prepareCorrection(options: {
      constraints: StoryProductionConstraints;
      locale: "zh" | "en";
      seconds: number;
      root: "episode" | "firstEpisode";
      checkpoint: (script: Script, missing: number[]) => Promise<void>;
    }) {
      if (!draft) return;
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
