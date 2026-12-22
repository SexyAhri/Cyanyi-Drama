import { z } from "zod";
import { getCustomProjectArtStyleDescription, getProjectArtStyleLabel } from "@/lib/projects/art-style";
import type { StoryPackage } from "./story-package-contract";
import { buildSceneReferenceSlots, canonicalStoryAssetName, sceneReferenceHeader } from "./story-scene-references";
import { sceneDialogueBlock, type StoryProductionConstraints } from "./story-quality-contract";
import { speechSeconds } from "./story-shot-plan";

const text = z.string().trim().min(1);
const line = z.object({ speaker: text, line: text });
const beat = z.object({ action: text, camera: z.string().default("") });
const scene = z.object({
  timeOfDay: z.string().default(""),
  location: text,
  durationSeconds: z.number().positive().optional(),
  characters: z.array(text).default([]),
  props: z.array(text).default([]),
  action: text,
  dialogue: z.array(line).default([]),
  opening: z.string().default(""),
  beats: z.array(beat).default([]),
  camera: z.string().default(""),
  sound: z.string().default(""),
  endState: z.string().default(""),
});
export const scriptEpisodeSchema = z.object({
  title: text,
  synopsis: z.string().default(""),
  endingHook: z.string().default(""),
  scenes: z.array(scene).min(1),
});

export function scriptEpisodeInstructions(locale: "zh" | "en") {
  return locale === "en"
    ? "Write the episode as dramatic scenes in story order. Use the actual opening location, including temporary sets. Give each scene a timeOfDay, approximate durationSeconds, cast, visible props, action, ordered dialogue (speaker and line once), sound and endState. Describe a single visible instant in opening. Give each beat a named subject, visible action or reaction, and a brief framing or camera movement. For a hand, expression or prop contact, name the person it belongs to. Preserve screen direction and show where the movement lands. Group related changes into 2–6 second beats without forcing a cut. Do not repeat dialogue in action or camera. No numbering, timecodes, reference bindings or generation prompts."
    : "按剧情顺序写连续场次，场数和镜头数分开。location 写开场实际地点，临时地点照实写，不借用相邻建筑或目的地。timeOfDay 只写时段。估算每场 durationSeconds，列出实际出场的人物、可见道具、动作、环境声和结束状态。对白只写在 dialogue，按顺序写 speaker 和 line。opening 描述一个静止的开场瞬间。beats 按动作、视线和接话变化组织，每拍以 2–6 秒为主，同一机位可以连续表演。每拍写明人物原名、动作对象、可见反应或落点，手部、神情和道具接触要有明确归属。保持视线和动作方向连续，空镜写清物象变化。camera 简写景别与运镜。action 和 camera 不写对白原文或复述。不输出编号、时间码、图片槽位和生成提示词。";
}

type Row = Record<string, unknown>;
const record = (value: unknown): Row => value && typeof value === "object" && !Array.isArray(value) ? value as Row : {};
const clean = (value: unknown) => typeof value === "string" ? value.trim() : "";
const names = (value: unknown) => (Array.isArray(value) ? value : clean(value).split(/[、,，]/u))
  .map(item => clean(item) || clean(record(item).name)).filter(Boolean);

// Normalize presentation differences before schema validation. A line without a
// speaker still requires a correction. Never drop it or guess from another turn.
function normalizeDialogue(input: unknown) {
  if (input == null || input === "") return [];
  const rows = typeof input === "string" ? input.split(/\r?\n/u).filter(s => s.trim()) : Array.isArray(input) ? input : [input];
  return rows.map(item => {
    const row = record(item);
    const words = clean(row.line) || clean(row.text) || clean(row.content) || clean(item);
    const speaker = clean(row.speaker) || clean(row.character);
    if (speaker) return { speaker, line: words };
    const pair = words.match(/^([^：:\n]{1,50})[：:]\s*(.+)$/u);
    return pair ? { speaker: pair[1], line: pair[2] } : { speaker: "", line: words };
  });
}

export function normalizeScriptEpisodeResponse(value: unknown) {
  const root = record(value);
  const raw = record(root.episode ?? root.firstEpisode ?? value);
  if (!Array.isArray(raw.scenes)) return value;
  const scenes = raw.scenes.map(item => {
    const s = record(item);
    const parts = clean(s.heading).split(/[·•]/u).map(part => part.trim());
    if (/^(内景|外景|INT|EXT)$/iu.test(parts[0])) parts.shift();
    const duration = Number(String(s.durationSeconds ?? "").replace(/\s*(秒|s|seconds?)$/i, ""));
    const cues = s.beats ?? record(s.productionDesign).motionBeats;
    const beats = Array.isArray(cues) ? cues.flatMap(item => {
      const action = clean(record(item).action) || clean(item);
      return action ? [{ action, camera: clean(record(item).camera) }] : [];
    }) : [];
    return {
      timeOfDay: clean(s.timeOfDay) || clean(record(s.heading).time) || parts[1] || "",
      location: clean(s.location) || clean(record(s.heading).location) || (parts.length > 1 ? parts[0] : ""),
      durationSeconds: Number.isFinite(duration) && duration > 0 ? duration : undefined,
      characters: names(s.characters), props: names(s.props),
      action: clean(s.action) || clean(s.description) || beats.map(b => b.action).join(" "),
      dialogue: normalizeDialogue(s.dialogue ?? s.lines),
      opening: clean(s.opening) || clean(record(record(s.continuity).startState).body),
      camera: clean(s.camera), sound: clean(s.sound), endState: clean(s.endState),
      beats,
    };
  });
  const episode = { title: clean(raw.title), scenes, synopsis: clean(raw.synopsis), endingHook: clean(raw.endingHook) };
  return { episode, firstEpisode: episode };
}

type Draft = z.infer<typeof scriptEpisodeSchema>;
type Options = {
  locale: "zh" | "en";
  targetSeconds: number;
  assets: Pick<StoryPackage, "characters" | "locations" | "props">;
  style: string;
  ratio: string;
  constraints?: StoryProductionConstraints;
};

// Allocate integer seconds once. The shot planner can extend a segment for speech
// or a fixed model duration, but never removes lines to hit this writing target.
function durations(scenes: Draft["scenes"], target: number) {
  const weights = scenes.map(s => s.durationSeconds ?? Math.max(1, s.beats.length * 3,
    s.dialogue.reduce((n, d) => n + speechSeconds(d.line), 0)));
  const total = weights.reduce((a, b) => a + b, 0);
  const budget = Math.max(target, scenes.length);
  let allocated = 0, cumulative = 0;
  return weights.map((weight, index) => {
    cumulative += weight;
    const boundary = Math.min(budget - (scenes.length - index - 1),
      Math.max(allocated + 1, Math.round(budget * cumulative / total)));
    const seconds = boundary - allocated;
    allocated = boundary;
    return seconds;
  });
}

export function compileScriptEpisode(draft: Draft, options: Options): StoryPackage["firstEpisode"] {
  const { locale, assets, targetSeconds } = options;
  const en = locale === "en";
  const style = getCustomProjectArtStyleDescription(options.style) || getProjectArtStyleLabel(options.style, locale);
  const registry = {
    character: assets.characters.map(x => x.name),
    location: assets.locations.map(x => x.name),
    prop: assets.props.map(x => x.name),
  };
  const seconds = durations(draft.scenes, targetSeconds);
  const scenes = draft.scenes.map((s, index) => {
    const durationSeconds = seconds[index];
    const location = canonicalStoryAssetName(s.location, registry.location);
    const dialogue = s.dialogue.map(d => ({ ...d, speaker: canonicalStoryAssetName(d.speaker, registry.character) }));
    const characters = [...new Set([...s.characters.map(n => canonicalStoryAssetName(n, registry.character)), ...dialogue.map(d => d.speaker)])];
    const props = options.constraints?.propPolicy === "inline"
      ? [] : [...new Set(s.props.map(n => canonicalStoryAssetName(n, registry.prop)))];
    const imageReferenceSlots = buildSceneReferenceSlots({ characters, location, props })
      .filter(slot => registry[slot.kind].includes(slot.name)).map((slot, i) => ({ ...slot, number: i + 1 }));
    const camera = s.camera || s.beats[0]?.camera || (en ? "Medium shot" : "中景");
    const beats = s.beats.length ? s.beats.map(b => ({ action: b.action, camera: b.camera || camera }))
      : [{ action: s.action, camera }];
    const openingText = s.opening || beats[0].action;
    const opening = openingText.split(/随后|然后|接着|\bthen\b|[。；;]/iu)[0].trim() || openingText;
    const endState = s.endState || beats.at(-1)!.action;
    const sound = s.sound || (en ? "Ambient sound" : "现场环境声");
    const heading = [location, s.timeOfDay].filter(Boolean).join("·");
    const imagePrompt = [style, location, beats[0].camera, opening].filter(Boolean).join(en ? ". " : "。");
    const videoPrompt = [
      sceneReferenceHeader(imageReferenceSlots, locale),
      [durationSeconds + (en ? "s" : "秒"), style, options.ratio, location].join(en ? ", " : "，"),
      ...beats.map(b => [b.camera, b.action].join(en ? ", " : "，")),
      sound, sceneDialogueBlock(dialogue, en),
    ].filter(Boolean).join("\n");
    return {
      sceneNumber: index + 1, heading, durationSeconds, location, characters, props, action: s.action, dialogue,
      camera, sound, endState, imageReferenceSlots, imagePrompt, videoPrompt, shotCues: { opening, beats },
    };
  });
  return {
    title: draft.title, synopsis: draft.synopsis || scenes[0].action,
    endingHook: draft.endingHook || scenes.at(-1)!.endState, targetDurationSeconds: targetSeconds, scenes,
  };
}
