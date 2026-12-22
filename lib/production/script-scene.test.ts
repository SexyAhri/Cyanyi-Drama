import { describe, expect, it } from "vitest";
import { compileScriptEpisode, normalizeScriptEpisodeResponse, scriptEpisodeSchema } from "./script-scene";
import { StoryPackageFirstEpisodeSchema } from "./story-package-contract";
import { makePackage } from "./story-package-test-fixture";
import { planStoryShots } from "./story-shot-plan";
import { z } from "zod";

const parse = (scenes: unknown[]) => z.object({ episode: scriptEpisodeSchema })
  .parse(normalizeScriptEpisodeResponse({ episode: { title: "试稿", scenes } })).episode;
const assets = makePackage();
const options = { locale: "zh" as const, assets, targetSeconds: 120, style: "american-comic", ratio: "9:16" };

describe("script to shots", () => {
  it("keeps every line and localizes asset references across a series and different model limits", () => {
    for (let n = 1; n <= 20; n++) {
      const draft = parse(Array.from({ length: 3 + n % 6 }, (_, i) => ({
        sceneNumber: 88, heading: i % 2 ? "渡口·晨" : "修理铺·夜",
        durationSeconds: i % 2 ? "19秒" : null, characters: "阿青、过客",
        action: "阿青把旧零件交给过客。", props: ["旧零件"],
        dialogue: i % 2 ? "过客：带走？\n阿青：等一下。" : [{ character: "阿青", text: "检查一下。" }],
        opening: "阿青抬手，随后过客接住。", beats: [{ action: "阿青抬手", camera: "近景" }, "过客接住"],
        imageReferenceSlots: [{ number: 1 }, { number: 1 }], videoPrompt: "不要引用这段文字",
      })));
      const episode = StoryPackageFirstEpisodeSchema.shape.firstEpisode.parse(compileScriptEpisode(draft, options));
      expect(episode.scenes.reduce((n, s) => n + s.durationSeconds, 0)).toBe(120);
      const limits = { minDurationSeconds: 1, maxDurationSeconds: [5, 8, 10, 15][n % 4] };
      const groups = planStoryShots({ ...assets, firstEpisode: episode }, limits);
      for (const [index, shots] of groups.entries()) {
        const scene = episode.scenes[index];
        expect(scene.sceneNumber).toBe(index + 1);
        expect(scene.imagePrompt).not.toContain("随后");
        expect(scene.imageReferenceSlots.map(slot => slot.name)).not.toContain("过客");
        expect(scene.imageReferenceSlots.map(slot => slot.name)).not.toContain("渡口");
        expect(shots.flatMap(s => s.lines.map(l => [l.speaker, l.content]))).toEqual(scene.dialogue.map(l => [l.speaker, l.line]));
        expect(shots.every(s => s.duration <= limits.maxDurationSeconds && !s.videoPrompt.includes("不要引用"))).toBe(true);
      }
    }
  });

  it("keeps inline prop descriptions in the action without creating reference slots", () => {
    const draft = parse([{ location: "修理铺", action: "阿青检查旧零件。", props: ["旧零件"] }]);
    const episode = compileScriptEpisode(draft, { ...options, constraints: { propPolicy: "inline" } });
    expect(episode.scenes[0].props).toEqual([]);
    expect(episode.scenes[0].action).toContain("旧零件");
    expect(episode.scenes[0].imageReferenceSlots).toEqual([{ number: 1, name: "修理铺", kind: "location" }]);
  });

  it("uses the opening location for scene heading and image even if a previous heading mentions a different set", () => {
    const draft = parse([{ heading: "修理铺·清晨", location: "外门杂货铺", beats: [{ action: "阿青到摊前。" }] }]);
    const [scene] = compileScriptEpisode(draft, options).scenes;
    expect(scene.heading).toBe("外门杂货铺·清晨");
    expect(scene.action).toBe("阿青到摊前。");
    expect(scene.imagePrompt).toContain("外门杂货铺");
    expect(scene.videoPrompt).not.toContain("修理铺");
    expect(scene.imageReferenceSlots).toEqual([]);
  });

  it("requires a usable scene and never silently discards unattributed dialogue", () => {
    expect(() => parse([])).toThrow();
    expect(() => parse([{ action: "阿青回头。", location: "门前", dialogue: ["别走！"] }])).toThrow();
  });
});
