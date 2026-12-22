import { expect, it } from "vitest";
import { z } from "zod";
import { generateStructuredOutput } from "@/lib/llm/structured-output";
import { planScriptRepair, trackScriptDraft } from "./script-recovery";
import { scriptEpisodeSchema } from "./script-scene";

const scene = (n: number) => ({
  location: "药房", action: "动作 " + n,
  dialogue: [{ speaker: "阿青", line: "台词 " + n }],
});
const six = { title: "药碾", scenes: [1, 2, 3, 4, 5, 6].map(scene) };
const missingSpeaker = { ...scene(2), dialogue: ["这是谁的？"] };

const overnight = {
  location: "车间", timeOfDay: "晚间至次日早晨", durationSeconds: 90, action: "两人守到天亮，再取出成品。",
  dialogue: [scene(1).dialogue[0], scene(2).dialogue[0]],
  beats: Array.from({ length: 18 }, (_, i) => ({ action: "工人查看第" + (i + 1) + "块样品", cutBefore: i === 9 })),
};

it("reviews a skipped night within one location, unless the writer explicitly requested a single scene", async () => {
  const tracker = trackScriptDraft();
  tracker.normalize({ title: "开窑", scenes: [overnight] });
  expect(tracker.checkPacing(90, "episode", 1)).toEqual([]);
  expect(tracker.checkPacing(90, "episode")).toMatchObject([{ code: "script_scene_boundary" }]);
  const task = await tracker.prepareCorrection({
    constraints: {}, seconds: 90, locale: "zh", root: "episode", checkpoint: async () => {},
  });
  expect(task).toContain("分场");
  const corrected = tracker.normalize({ title: "其他标题", scenes: [
    { ...scene(1), location: "车间", timeOfDay: "晚间", beats: overnight.beats.slice(0, 9) },
    { ...scene(2), location: "车间", timeOfDay: "早晨", beats: overnight.beats.slice(9) },
  ] });
  expect(corrected.episode?.title).toBe("开窑");
  expect(corrected.episode?.scenes.map(s => s.timeOfDay)).toEqual(["晚间", "早晨"]);
  expect(tracker.checkPacing(90, "episode")).toEqual([]);
});

it.each(["ok", "wrong place", "invented place", "no time", "same time", "lost line", "lost action"])(
  "prioritizes the time jump and protects the rest of the episode when reviewing boundaries (%s)", async variant => {
    const tracker = trackScriptDraft();
    const first = { ...overnight, timeOfDay: "早晨", beats: overnight.beats.map((b, i) => ({ ...b, cutBefore: i % 3 === 1 })) };
    const last = { ...scene(3), durationSeconds: 12 };
    tracker.normalize({ title: "二次试烧", scenes: [first, overnight, last] });
    expect(tracker.checkPacing(192, "firstEpisode")).toMatchObject([{ path: "firstEpisode.scenes.1" }]);
    const prompt = await tracker.prepareCorrection({
      constraints: {}, seconds: 192, locale: "zh", root: "firstEpisode", checkpoint: async () => {},
    });
    expect(prompt).toContain("只复核第 2 场");
    const scenes = [
      { ...scene(1), location: "车间", timeOfDay: "晚间", beats: overnight.beats.slice(0, 9) },
      { ...scene(2), location: "车间", timeOfDay: "清晨", beats: overnight.beats.slice(9) },
    ];
    if (variant === "wrong place") scenes[0].location = "仓库";
    if (variant === "invented place") scenes[1].location = "机场";
    if (variant === "no time") scenes[1].timeOfDay = "";
    if (variant === "same time") scenes[1].timeOfDay = "晚间";
    if (variant === "lost line") scenes[1].dialogue = [];
    if (variant === "lost action") scenes[1].beats = [];
    const output = scriptEpisodeSchema.parse(tracker.normalize({ firstEpisode: { scenes } }).firstEpisode);
    expect(output.title).toBe("二次试烧");
    expect(output.scenes.map(s => s.timeOfDay)).toEqual(variant === "ok"
      ? ["早晨", "晚间", "清晨", ""] : ["早晨", "晚间至次日早晨", ""]);
    expect(output.scenes[0].action).toBe(first.action);
    expect(output.scenes.at(-1)?.action).toBe(last.action);
    expect(output.scenes.flatMap(s => s.dialogue)).toEqual([first, overnight, last].flatMap(s => s.dialogue));
  },
);

it("keeps a continuous exchange, but checks multiple major turns in a long scene and rejects changed dialogue", async () => {
  const tracker = trackScriptDraft();
  const single = { ...overnight, timeOfDay: "下午", action: "对照样品" };
  tracker.normalize({ title: "试烧", scenes: [single] });
  expect(tracker.checkPacing(90, "episode")).toEqual([]);
  const manyTurns = { ...single, beats: single.beats.map((beat, i) => ({ ...beat, cutBefore: i % 4 === 0 })) };
  tracker.normalize({ title: "试烧", scenes: [manyTurns] });
  expect(tracker.checkPacing(90, "episode")).toMatchObject([{ code: "script_scene_boundary" }]);
  await tracker.prepareCorrection({
    constraints: {}, seconds: 90, locale: "zh", root: "episode", checkpoint: async () => {},
  });
  const invalid = tracker.normalize({ scenes: [
    { ...single, dialogue: [scene(1).dialogue[0]] },
    { ...single, dialogue: [scene(3).dialogue[0]] },
  ] });
  expect(invalid.episode?.scenes).toHaveLength(1);
  expect(invalid.episode?.scenes[0].dialogue).toEqual(single.dialogue);
});

it.each([0, 1, 2])("retains a valid short script when optional expansion is unavailable or invalid (budget %i)", async maxCorrectionAttempts => {
  const tracker = trackScriptDraft();
  let calls = 0;
  const output = await generateStructuredOutput({
    prompt: "续写", schema: z.object({ episode: scriptEpisodeSchema }),
    maxCorrectionAttempts, normalizeRaw: tracker.normalize,
    validate: () => tracker.checkPacing(90, "episode"),
    prepareCorrection: () => tracker.prepareCorrection({
      constraints: {}, seconds: 90, locale: "zh", root: "episode", checkpoint: async () => {},
    }),
    request: async () => ++calls === 1 ? JSON.stringify({ episode: { title: "迟到", scenes: [scene(1)] } }) : "",
  });
  expect(output.data.episode.scenes).toMatchObject([scene(1)]);
  expect(calls).toBe(maxCorrectionAttempts ? 2 : 1);
  expect(output.correctionAttempts).toBe(calls - 1);
});

it("does not reject a repaired script for pacing after the only correction has been used", async () => {
  const tracker = trackScriptDraft();
  let calls = 0;
  const result = await generateStructuredOutput({
    prompt: "续写", schema: z.object({ episode: scriptEpisodeSchema }),
    maxCorrectionAttempts: 1, normalizeRaw: tracker.normalize,
    validate: () => tracker.checkPacing(90, "episode"),
    prepareCorrection: () => tracker.prepareCorrection({
      constraints: {}, seconds: 90, locale: "zh", root: "episode", checkpoint: async () => {},
    }),
    request: async () => JSON.stringify({ episode: { title: "迟到", scenes: [++calls === 1 ? missingSpeaker : scene(2)] } }),
  });
  expect(calls).toBe(2);
  expect(result.data.episode.scenes).toMatchObject([scene(2)]);
});

it("respects a short intentional insert and never replaces a fuller action with directions alone", async () => {
  const tracker = trackScriptDraft(undefined, "扣门");
  const short = { location: "走廊", durationSeconds: 4, action: "钥匙落地", beats: ["钥匙落地"] };
  const long = { location: "屋内", durationSeconds: 56, action: "他去开门", beats: ["起身", "伸手转动门锁"] };
  tracker.normalize({ scenes: [short, long] });
  expect(tracker.checkPacing(60, "episode")).toHaveLength(1);
  const task = await tracker.prepareCorrection({
    constraints: {}, seconds: 60, locale: "zh", root: "episode", checkpoint: async () => {},
  });
  expect(task).toContain("只返回第 2 场");
  const revised = tracker.normalize({ scenes: [{ ...long, beats: ["特写，俯拍"] }] });
  expect(scriptEpisodeSchema.parse(revised.episode).scenes[1].beats.map(beat => beat.action)).toEqual(long.beats);
  expect(tracker.checkPacing(60, "episode")).toEqual([]);
});

it.each(["episode", "firstEpisode"] as const)("uses a single correction to expand only the thin scene in %s", async root => {
  const tracker = trackScriptDraft();
  const requests: string[] = [];
  const rich = { ...scene(1), beats: ["他站到柜前", "拉开抽屉", "取出药签", "摊开纸包", "露出一片碎瓷"] };
  const thin = { ...scene(2), durationSeconds: 30, beats: ["近景，侧逆光", "阿青回头", "阿青回头"] };
  const result = await generateStructuredOutput({
    prompt: "写两场戏",
    schema: z.object({ episode: scriptEpisodeSchema, firstEpisode: scriptEpisodeSchema }),
    maxCorrectionAttempts: 2,
    normalizeRaw: tracker.normalize,
    validate: () => tracker.checkPacing(60, root),
    prepareCorrection: () => tracker.prepareCorrection({
      root, seconds: 60, locale: "zh", constraints: { sceneCount: 2 }, checkpoint: async () => {},
    }),
    request: async messages => {
      requests.push(messages.at(-1)!.content);
      const scenes = requests.length === 1 ? [rich, thin] : [{
        ...scene(999), dialogue: [{ speaker: "旁人", line: "错误改词" }],
        beats: [{ action: "阿青回头", lineNumber: 1 }, { action: "她看向药签", cutBefore: true }],
      }];
      return JSON.stringify({ [root]: { title: "药碾", scenes } });
    },
  });
  expect(requests).toHaveLength(2);
  expect(requests[1]).toContain("只返回第 2 场");
  expect(result.data[root].scenes[0].beats.map(beat => beat.action)).toEqual(rich.beats);
  expect(result.data[root].scenes[1]).toMatchObject({ ...scene(2),
    beats: [{ action: "阿青回头", lineNumber: 1 }, { action: "她看向药签", cutBefore: true }],
  });
});

it("checkpoints before an allowed correction and narrows a second request to the remaining scene", async () => {
  const tracker = trackScriptDraft(undefined, "药碾");
  const requests: string[] = [];
  const missing: number[][] = [];
  const result = await generateStructuredOutput({
    prompt: "第一集",
    schema: z.object({ firstEpisode: scriptEpisodeSchema }),
    maxCorrectionAttempts: 2,
    normalizeRaw: tracker.normalize,
    prepareCorrection: () => tracker.prepareCorrection({
      root: "firstEpisode", seconds: 90, locale: "zh", constraints: { sceneCount: 4 },
      checkpoint: async (_draft, numbers) => { missing.push(numbers); },
    }),
    request: async messages => {
      expect(missing.length).toBe(requests.length);
      requests.push(messages.at(-1)!.content);
      const scenes = requests.length === 1 ? [scene(1), missingSpeaker, scene(3), missingSpeaker]
        : requests.length === 2 ? [scene(2), missingSpeaker] : [scene(4)];
      return JSON.stringify({ firstEpisode: { scenes } });
    },
  });
  expect(missing).toEqual([[2, 4], [4]]);
  expect(requests[1]).toContain("只返回第 2、4 场");
  expect(requests[2]).toContain("只返回第 4 场");
  expect(result.data.firstEpisode.scenes).toMatchObject([1, 2, 3, 4].map(scene));
});

it("never starts a paid correction when the correction allowance is zero", async () => {
  const tracker = trackScriptDraft();
  let requests = 0;
  await expect(generateStructuredOutput({
    prompt: "续写", schema: z.object({ episode: scriptEpisodeSchema }),
    normalizeRaw: tracker.normalize,
    maxCorrectionAttempts: 0,
    prepareCorrection: async () => { throw Error("unexpected correction"); },
    request: async () => {
      requests++;
      return JSON.stringify({ episode: { ...six, scenes: [scene(1), missingSpeaker] } });
    },
  })).rejects.toThrow("STRUCTURED_SCHEMA_INVALID");
  expect(requests).toBe(1);
  expect(tracker.draft?.scenes).toHaveLength(2);
});

it("preserves six complete scenes, requesting only the seventh when its absence is known", () => {
  const repair = planScriptRepair({ firstEpisode: six }, { sceneCount: 7 });
  expect(repair?.missing).toEqual([7]);
  const result = repair?.merge({ firstEpisode: { scenes: [scene(7)] } });
  expect(scriptEpisodeSchema.parse(result).scenes.map(s => s.action)).toEqual(
    [1, 2, 3, 4, 5, 6, 7].map(n => scene(n).action),
  );
  expect(planScriptRepair({ firstEpisode: six }, {})).toBeUndefined();
  expect(planScriptRepair({ firstEpisode: six }, { sceneCount: 3 })).toBeUndefined();
});

it("repairs only broken dialogue, even if the provider repeats the full script", () => {
  const repair = planScriptRepair({ episode: { ...six, scenes: [scene(1), missingSpeaker, scene(3)] } }, {});
  expect(repair?.missing).toEqual([2]);
  expect(repair?.merge({ scenes: [scene(12), scene(14)] })).toBeUndefined();
  const tracker = trackScriptDraft(repair);
  const result = tracker.normalize({ scenes: [scene(80), scene(2), scene(90)] });
  expect(result).toMatchObject({ episode: { title: six.title, scenes: [scene(1), scene(2), scene(3)] } });
  expect(tracker.draft?.scenes).toMatchObject([{ sceneNumber: 1 }, { sceneNumber: 2 }, { sceneNumber: 3 }]);
});

it("keeps the most complete readable response during failed correction and respects global limits", () => {
  const tracker = trackScriptDraft(undefined, "药房");
  tracker.normalize({ scenes: [scene(1), missingSpeaker, { ...scene(3), location: "药堂" }] });
  tracker.normalize({ scenes: [missingSpeaker] });
  expect(tracker.draft?.scenes).toHaveLength(3);
  expect(planScriptRepair(tracker.draft, { locationCount: 1 })).toBeUndefined();
  expect(planScriptRepair(tracker.draft, { sceneCount: 4 })?.missing).toEqual([2, 4]);
  expect(planScriptRepair({ episode: { scenes: [missingSpeaker] } }, {})).toBeUndefined();
});
