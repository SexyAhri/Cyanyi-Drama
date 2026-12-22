import { z } from "zod";
import { getCustomProjectArtStyleDescription, getProjectArtStyleLabel } from "@/lib/projects/art-style";
import { shotCueSchema, type StoryPackage } from "./story-package-contract";
import { separateDirection, visibleCues } from "./story-direction";
import { buildSceneReferenceSlots, canonicalStoryAssetName, sceneReferenceHeader } from "./story-scene-references";
import { sceneDialogueBlock, type StoryProductionConstraints } from "./story-quality-contract";
import { scenePerformanceCapacity, speechSeconds } from "./story-shot-plan";

const text = z.string().trim().min(1);
const line = z.object({ speaker: text, line: text });
const beat = shotCueSchema.extend({ camera: z.string().default("") });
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

// Keep the previous request identity available for paid drafts awaiting adoption.
export const previousScriptEpisodeSchema = scriptEpisodeSchema.extend({
  scenes: z.array(scene.extend({ beats: z.array(beat.omit({ cutBefore: true, lineNumber: true })).default([]) })).min(1),
});

export function previousScriptInstructions(locale: "zh" | "en") {
  return locale === "en"
    ? "Write the episode as dramatic scenes in story order. Use the actual opening location, including temporary sets. Give each scene a timeOfDay, approximate durationSeconds, cast, visible props, action, ordered dialogue (speaker and line once), sound and endState. Describe a single visible instant in opening. Give each beat a named subject, visible action or reaction, and a brief framing or camera movement. For a hand, expression or prop contact, name the person it belongs to. Preserve screen direction and show where the movement lands. Group related changes into 2–6 second beats without forcing a cut. Do not repeat dialogue in action or camera. No numbering, timecodes, reference bindings or generation prompts."
    : "按剧情顺序写连续场次，场数和镜头数分开。location 写开场实际地点，临时地点照实写，不借用相邻建筑或目的地。timeOfDay 只写时段。估算每场 durationSeconds，列出实际出场的人物、可见道具、动作、环境声和结束状态。对白只写在 dialogue，按顺序写 speaker 和 line。opening 描述一个静止的开场瞬间。beats 按动作、视线和接话变化组织，每拍以 2–6 秒为主，同一机位可以连续表演。每拍写明人物原名、动作对象、可见反应或落点，手部、神情和道具接触要有明确归属。保持视线和动作方向连续，空镜写清物象变化。camera 简写景别与运镜。action 和 camera 不写对白原文或复述。不输出编号、时间码、图片槽位和生成提示词。";
}

export function scriptEpisodeInstructions(locale: "zh" | "en") {
  const direction = locale === "en" ? [
    "Plan scenes BEFORE shots. Follow explicit counts. Otherwise each scene pursues one immediate objective and ends on a visible result. Start another scene at a time skip, a location change, or the next independent objective. Reuse the exact location name when staying on the same set. timeOfDay is a single period, never a range.",
    "Scenes often last 30–60s. In a 90s episode consider two or three distinct stages. Keep one sustained exchange together if it truly has one goal. Do not merge separate tasks just because time and place are continuous. Never divide solely to satisfy a number.",
    "Keep setup, action and response together. Reserve cutBefore=true for a reveal or reversal that must open a separate video. A close-up, reply or change of framing alone needs no cut. On the beat where a line is actually heard (including a recording or off-screen line), set lineNumber to its 1-based dialogue position in THIS scene, once per line, in order. Omit it on silent reactions.",
    "Use one short sentence per beat.action naming the subject and one visible action or reaction. Keep beat.camera to brief framing and optional motion. Do not retell the action there. Carry hand, gaze and prop positions into the next beat. Include what changes in a silent insert.",
    "Budget actual speech plus performance. Aim for 2–4 connected beats per 8–12s video when possible. Use a short standalone insert only if it needs to stand alone. Before returning, fill any shortfall with motivated actions, discoveries and reactions from this episode. Never pad with camera notes, repeated poses or events from the next episode.",
  ] : [
    "先分场，再写每场的 beats。明确指定场数时照办。否则每场围绕一个当下要完成的行动目标，写到出现可见结果。发生时间跳跃、进入新地点、上一件事已有结果又要解决新的问题，都另起一个 scenes 元素。同地换目标可连着几场，location 保持原名。timeOfDay 只填一个时段，不跨时段合写。",
    "常见场长 30–60 秒，90 秒的故事先考虑能否分出两三个完整阶段。比如同一房间里找到账本和随后拿账本与人对质，分别成场。围绕同一个目标的连续交锋可以保留一场。不要为了凑数字拆场，也不要照搬上一集的场数。",
    "铺垫、行动与反馈尽量连在一起。只有必须独立起段的揭示或反转才标 cutBefore=true。手部特写、换景别、转身、接话、反打都可以在段内完成。每句对白在声音实际响起的那一拍写 lineNumber，录音和画外音也一样。按本场 dialogue 从 1 开始顺序对应，每句只标一次，静默反应省略该字段。",
    "每拍 action 用一句短句写清人名和一个可见动作或反应。camera 只写简短景别和必要的运镜，如“手部特写，固定”，不复述动作。空镜也写清具体物象或环境变化。手、视线、道具位置前后衔接，动作完成后不要重复。",
    "按每秒约 4.5 个汉字核对口播，规格允许时每段视频优先 8–12 秒，容纳 2–4 拍连续动作。只有确需单独呈现的插镜才独立用 2–4 秒，给表演留余量。提交前按目标时长逐场检查，内容不足时补足本集有因果的动作、发现与听者反应，禁止拉长空白、重复姿态、堆摄影说明或挪用下集事件。",
  ];
  const script = previousScriptInstructions(locale)
    .replace("No numbering,", "No scene numbering,")
    .replace("不输出编号", "不输出场次编号");
  return [script, ...direction].join("\n");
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
    const cues = s.beats ?? record(s.shotCues).beats ?? record(s.productionDesign).motionBeats;
    const beats = Array.isArray(cues) ? cues.flatMap(item => {
      const action = clean(record(item).action) || clean(item);
      const cue = record(item);
      const lineNumber = Number(cue.lineNumber);
      return action ? [{ action, camera: clean(cue.camera),
        ...(cue.cutBefore === true && { cutBefore: true }),
        ...(Number.isInteger(lineNumber) && lineNumber > 0 && { lineNumber }),
      }] : [];
    }) : [];
    const action = clean(s.action) || clean(s.description) || beats.map(b => b.action).join(" ");
    return {
      timeOfDay: clean(s.timeOfDay) || clean(record(s.heading).time) || parts[1] || "",
      location: clean(s.location) || clean(record(s.heading).location) || (parts.length > 1 ? parts[0] : ""),
      durationSeconds: Number.isFinite(duration) && duration > 0 ? duration : undefined,
      characters: names(s.characters), props: names(s.props),
      action: separateDirection(action).action || beats.map(b => separateDirection(b.action).action).filter(Boolean).join(" "),
      dialogue: normalizeDialogue(s.dialogue ?? s.lines),
      opening: clean(s.opening) || clean(record(s.shotCues).opening) || clean(record(record(s.continuity).startState).body),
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

// Keep the writing target, but don't let a generous estimate for a sparse scene
// take time from another scene's actual dialogue or performance.
function durations(scenes: Draft["scenes"], cues: Draft["scenes"][number]["beats"][], target: number) {
  const capacities = scenes.map((scene, index) => Math.max(1, scenePerformanceCapacity(cues[index], scene.dialogue)));
  const weights = scenes.map((s, index) => {
    const spoken = s.dialogue.reduce((n, d) => n + speechSeconds(d.line), 0);
    const estimate = s.durationSeconds ?? Math.max(1, cues[index].length * 3, spoken);
    return Math.max(1, spoken, Math.min(estimate, capacities[index]));
  });
  const total = weights.reduce((a, b) => a + b, 0);
  const budget = Math.max(target, scenes.length);
  let allocated = 0, cumulative = 0;
  const planned = weights.map((weight, index) => {
    cumulative += weight;
    const boundary = Math.min(budget - (scenes.length - index - 1),
      Math.max(allocated + 1, Math.round(budget * cumulative / total)));
    const seconds = boundary - allocated;
    allocated = boundary;
    return seconds;
  });
  // Scaling estimates to the episode target can stretch a short insert past
  // its capacity. Redistribute that excess before the shot planner caps it.
  const room = capacities.map((capacity, i) => Math.max(0, capacity - planned[i]));
  const available = room.reduce((sum, n) => sum + n, 0);
  const excess = planned.reduce((sum, n, i) => sum + Math.max(0, n - capacities[i]), 0);
  if (!excess || !available) return planned;
  // If the entire script is thin, preserve the writing target. The shot
  // planner will report the shorter playable total without padding.
  let transfer = Math.min(excess, available);
  let remainingRoom = available;
  for (let i = 0; i < planned.length && transfer; i++) {
    const give = Math.min(transfer, Math.max(0, planned[i] - capacities[i]));
    planned[i] -= give;
    transfer -= give;
  }
  transfer = Math.min(excess, available);
  for (let i = 0; i < planned.length && transfer; i++) {
    const add = Math.round(transfer * room[i] / remainingRoom);
    planned[i] += add;
    transfer -= add;
    remainingRoom -= room[i];
  }
  return planned;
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
  const directions = draft.scenes.map(s => {
    const camera = s.camera || s.beats[0]?.camera || (en ? "Medium shot" : "中景");
    const beats = visibleCues(s.beats, s.action, camera);
    return { camera, beats };
  });
  const seconds = durations(draft.scenes, directions.map(d => d.beats), targetSeconds);
  const scenes = draft.scenes.map((s, index) => {
    const durationSeconds = seconds[index];
    const location = canonicalStoryAssetName(s.location, registry.location);
    const dialogue = s.dialogue.map(d => ({ ...d, speaker: canonicalStoryAssetName(d.speaker, registry.character) }));
    const characters = [...new Set([...s.characters.map(n => canonicalStoryAssetName(n, registry.character)), ...dialogue.map(d => d.speaker)])];
    const props = options.constraints?.propPolicy === "inline"
      ? [] : [...new Set(s.props.map(n => canonicalStoryAssetName(n, registry.prop)))];
    const imageReferenceSlots = buildSceneReferenceSlots({ characters, location, props })
      .filter(slot => registry[slot.kind].includes(slot.name)).map((slot, i) => ({ ...slot, number: i + 1 }));
    const { camera, beats } = directions[index];
    if (!beats.length) throw new Error(en ? "Scene lacks a visible action." : "场次只有摄影说明，请补充画面与动作。");
    const openingText = separateDirection(s.opening).action || beats[0].action;
    const opening = openingText.split(/随后|然后|接着|\bthen\b|[。；;]/iu)[0].trim() || openingText;
    const endState = separateDirection(s.endState).action || beats.at(-1)!.action;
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
