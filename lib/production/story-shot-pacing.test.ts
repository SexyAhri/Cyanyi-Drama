import { describe, expect, it } from "vitest";
import { makePackage } from "./story-package-test-fixture";
import { groupShotUnits, planStoryShots } from "./story-shot-plan";

// Older scripts sometimes mark every detail and its reaction as separate cuts.
const scenes = [
  {
    seconds: 22, cuts: [4, 5],
    actions: ["客人递出旧表", "阿青擦去表盖上的泥", "客人指着划痕", "阿青撬开表盖", "一张纸条露出边角", "客人伸手去抢"],
    lines: ["能不能帮我看看这只表还走不走？", "这块表昨天就送来过一次了。", "那道划痕是我昨晚才弄出来的。", "你看这里。"],
  },
  {
    seconds: 20, cuts: [0, 4, 5],
    actions: ["客人按住表盖", "阿青抽出纸条", "客人拉下袖口", "阿青把纸条举到灯下", "纸条上浮出一个字", "客人的手抖了一下"],
    lines: ["这纸条是谁塞进去的？", "这得问你自己。", "我没碰过这张纸。"],
  },
  {
    seconds: 18, cuts: [1, 2, 3, 4, 5],
    actions: ["客人推开台灯", "阿青翻过纸条", "客人按住衣兜", "阿青摸到背面的钢印", "客人从口袋摸出印章", "阿青把两枚印迹对齐"],
    lines: ["修表就修表，别管闲事。", "这枚钢印怎么会在这儿？", "你认得这图案？"],
  },
];

function watchRepair() {
  const story = makePackage();
  story.firstEpisode.targetDurationSeconds = 60;
  story.firstEpisode.scenes = scenes.map(({ seconds, cuts, actions, lines }, i) => ({
    ...story.firstEpisode.scenes[i], durationSeconds: seconds, productionDesign: undefined,
    characters: ["客人", "阿青"], action: actions.join("。"),
    dialogue: lines.map((line, index) => ({ speaker: index % 2 ? "阿青" : "客人", line })),
    shotCues: {
      opening: actions[0],
      beats: actions.map((action, index) => ({
        action, camera: index >= 4 ? "特写" : "中景", cutBefore: cuts.includes(index),
        lineNumber: index < lines.length ? index + 1 : undefined,
      })),
    },
  }));
  return story;
}

describe("continuous performance under model duration limits", () => {
  it.each([
    { maxDurationSeconds: 10, counts: [3, 2, 2] },
    { maxDurationSeconds: 15, counts: [2, 2, 2] },
  ])("keeps the reveal with its reaction and respects each scene under a $maxDurationSeconds s ceiling", ({
    maxDurationSeconds, counts,
  }) => {
    const story = watchRepair();
    const groups = planStoryShots(story, { minDurationSeconds: 1, maxDurationSeconds });
    expect(groups.map(shots => shots.length)).toEqual(counts);
    for (const [i, shots] of groups.entries()) {
      expect(shots.reduce((n, shot) => n + shot.duration, 0)).toBe(scenes[i].seconds);
      expect(shots.every(shot => shot.duration >= 6 && shot.duration <= Math.min(maxDurationSeconds, 12))).toBe(true);
      expect(shots.every(shot => shot.motionBeats.length >= 2 && shot.motionBeats.length <= 4)).toBe(true);
      expect(shots.flatMap(shot => shot.motionBeats.map(beat => beat.action))).toEqual(scenes[i].actions);
      expect(shots.flatMap(shot => shot.lines.map(({ speaker, content }) => ({ speaker, line: content }))))
        .toEqual(story.firstEpisode.scenes[i].dialogue);
      expect(shots.at(-1)!.motionBeats.slice(-2).map(beat => beat.action)).toEqual(scenes[i].actions.slice(-2));
    }
  });

  it.each([
    { durationOptions: [6, 10], budgets: [22, 20, 18] },
    { durationOptions: [6], budgets: [24, 18, 18] },
  ])("trades time between scenes only when required by $durationOptions", ({ durationOptions, budgets }) => {
    const groups = planStoryShots(watchRepair(), { minDurationSeconds: 1, maxDurationSeconds: 10, durationOptions });
    expect(groups.map(scene => scene.reduce((n, shot) => n + shot.duration, 0))).toEqual(budgets);
    expect(groups.flat().every(shot => durationOptions.includes(shot.duration))).toBe(true);
  });

  it("applies the same pacing to silent local re-splits without stretching a separate short insert", () => {
    const range = { minDurationSeconds: 1, maxDurationSeconds: 15 };
    const units = scenes[2].actions.map((action, i) => ({
      action, camera: "特写", startSecond: i * 3, endSecond: (i + 1) * 3, cutBefore: i > 0,
    }));
    const shots = groupShotUnits(units, range, 18);
    expect(shots.map(shot => shot.duration)).toEqual([9, 9]);
    expect(shots.flatMap(shot => shot.units)).toEqual(units);
    expect(groupShotUnits(units.slice(0, 1), range, 3).map(shot => shot.duration)).toEqual([3]);
  });
});
