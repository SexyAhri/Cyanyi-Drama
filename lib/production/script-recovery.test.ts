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
