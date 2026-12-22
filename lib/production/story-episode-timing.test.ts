import { describe, expect, it } from "vitest";
import { fitEpisodeTiming } from "./story-episode-timing";
import { makePackage } from "./story-package-test-fixture";
import { validateFirstEpisode } from "./story-package-generation";

describe("first episode timing", () => {
  it("conforms the prompt, motion, effects and sound without rewriting dialogue or checkpoints", () => {
    const story = makePackage();
    const episode = story.firstEpisode;
    episode.targetDurationSeconds = 60;
    for (const scene of episode.scenes) {
      scene.dialogue[0].line = "等3至6秒。";
      scene.videoPrompt = "参考图槽位\n15 秒，0至3秒：" + scene.videoPrompt.replace("这是什么？", "等3至6秒。");
      const cue = { category: "炉火", description: "火花", evidence: ["炉子"] };
      scene.productionDesign!.vfxCues = [{ ...cue, atSecond: 12 }];
      scene.productionDesign!.sfxCues = [{ ...cue, startSecond: 6, endSecond: 15 }];
    }
    const before = structuredClone(episode);
    const timed = fitEpisodeTiming(episode);
    expect(episode).toEqual(before);
    expect(timed.scenes.map(scene => scene.durationSeconds)).toEqual([10, 10, 10, 10, 10, 10]);
    const first = timed.scenes[0];
    expect(first.productionDesign!.motionBeats[0].endSecond).toBe(10);
    expect(first.productionDesign!.sfxCues[0]).toMatchObject({ startSecond: 4, endSecond: 10 });
    expect(first.productionDesign!.vfxCues[0].atSecond).toBe(8);
    expect(first.videoPrompt).toContain("\n10 秒，0至2秒：");
    expect(first.videoPrompt).toContain("8-10 秒");
    expect(first.videoPrompt).toContain("阿青说：“等3至6秒。”");
    expect(validateFirstEpisode(timed, "zh", story, 60)).toEqual([]);
  });

  it("reserves more time for dialogue and leaves drafts that cannot fit for validation", () => {
    const episode = makePackage().firstEpisode;
    expect(fitEpisodeTiming(episode)).toBe(episode);
    episode.targetDurationSeconds = 61;
    const first = episode.scenes[0];
    first.dialogue[0].line = "这是什么？".repeat(17);
    first.videoPrompt = first.videoPrompt.replace("这是什么？", first.dialogue[0].line);
    const adjusted = fitEpisodeTiming(episode);
    expect(adjusted.scenes.reduce((sum, s) => sum + s.durationSeconds, 0)).toBe(61);
    expect(adjusted.scenes[0].durationSeconds).toBeGreaterThan(adjusted.scenes[1].durationSeconds);
    episode.targetDurationSeconds = 10;
    expect(fitEpisodeTiming(episode)).toBe(episode);
    expect(validateFirstEpisode(episode, "zh", undefined, 10)).toContainEqual(expect.objectContaining({ code: "episode_duration_out_of_range" }));
  });
});
