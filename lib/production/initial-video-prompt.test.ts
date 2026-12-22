import { describe, expect, it } from "vitest";
import { initialVideoPrompt, restoreActionSubject, shortCamera, videoPromptHeading } from "./initial-video-prompt";

const scene = {
  locale: "zh" as const,
  heading: ["写实江湖武侠", "渡口", "阴天散射光"],
  durationSeconds: 11,
  beats: [
    { startSecond: 0, endSecond: 4, action: "蒋三闻声侧头，眉头收紧", camera: "中景，缓慢推进" },
    { startSecond: 4, endSecond: 7, action: "沈青走下石阶，看见蒋三后停住", camera: "过肩镜头，焦点转移" },
    { startSecond: 7, endSecond: 11, action: "沈青右手握住剑柄，剑仍在鞘中", camera: "手部特写，固定" },
  ],
  narrative: "蒋三闻声侧头，沈青停在石阶边，伸手握住剑柄。",
};

describe("initial video prompt after shot allocation", () => {
  it("carries the exact timed performance into one editable prompt", () => {
    expect(initialVideoPrompt(scene)).toBe([
      "写实江湖武侠，渡口，阴天散射光",
      "0–4秒　中景 · 缓慢推进，蒋三闻声侧头，眉头收紧。",
      "4–7秒　过肩镜头 · 焦点转移，沈青走下石阶，看见蒋三后停住。",
      "7–11秒　手部特写 · 固定，沈青右手握住剑柄，剑仍在鞘中。",
    ].join("\n"));
  });

  it("preserves fractional source boundaries and the camera continuity of a single take", () => {
    expect(initialVideoPrompt({
      locale: "en", durationSeconds: 7, heading: ["Projection room"],
      beats: [
        { startSecond: 0, endSecond: 2.5, action: "Lin advances the reel by one frame.", camera: "Medium shot" },
        { startSecond: 2.5, endSecond: 7, action: "Zhou steadies the reel.", camera: "Slow tilt down" },
      ],
    })).toBe("Projection room\n0–2.5s Medium shot, Lin advances the reel by one frame.\n2.5–7s Slow tilt down, Zhou steadies the reel.");
  });

  it("keeps a three second insert on one concise timed line", () => {
    expect(initialVideoPrompt({
      ...scene, durationSeconds: 3, heading: [videoPromptHeading("beautiful-chinese-3d", "渡口", "zh")],
      beats: [{ ...scene.beats[2], startSecond: 0, endSecond: 3 }],
    })).toBe("唯美国风 3D，渡口\n0–3秒　手部特写 · 固定，沈青右手握住剑柄，剑仍在鞘中。");
    expect(shortCamera("递物口特写，切林晚手部收伞，手持跟拍")).toBe("递物口特写 · 手持跟拍");
    expect(shortCamera("中近景，手持轻跟")).toBe("中近景 · 手持轻跟");
    expect(shortCamera("Medium shot, slow tilt down")).toBe("Medium shot · slow tilt down");
    expect(shortCamera("Wide shot, locked-off camera")).toBe("Wide shot · locked-off camera");
    expect(videoPromptHeading(undefined, "Dock", "en")).toBe("Dock");
    expect(videoPromptHeading("beautiful-chinese-3d", null, "en")).toBe("Beautiful Chinese 3D");
  });

  it("uses the actual short shot boundaries instead of times copied from an earlier draft", () => {
    const text = initialVideoPrompt({
      ...scene, durationSeconds: 4, narrative: "0–7秒　蒋三侧头。\n7–11秒　沈青握住剑柄。",
      beats: [{ ...scene.beats[0], endSecond: 2 }, { ...scene.beats[2], startSecond: 2, endSecond: 4 }],
    });
    expect(text).toBe("写实江湖武侠，渡口，阴天散射光\n0–2秒　中景 · 缓慢推进，蒋三闻声侧头，眉头收紧。\n2–4秒　手部特写 · 固定，沈青右手握住剑柄，剑仍在鞘中。");
  });

  it("labels the whole shot once when the source has gaps, overlaps or no timings", () => {
    for (const beats of [
      [], [scene.beats[0], scene.beats[2]],
      [{ ...scene.beats[0], endSecond: 8 }, scene.beats[2]],
      [scene.beats[0], scene.beats[1]],
    ]) expect(initialVideoPrompt({ ...scene, beats })).toBe("写实江湖武侠，渡口，阴天散射光\n0–11秒　" + scene.narrative);
    expect(initialVideoPrompt({ ...scene, beats: [], narrative: "" })).not.toContain("秒");
  });

  it("never repeats a pose to fill a timeline", () => {
    const beats = [scene.beats[0], { ...scene.beats[0], startSecond: 4, endSecond: 11 }];
    expect(initialVideoPrompt({ ...scene, beats })).toBe("写实江湖武侠，渡口，阴天散射光\n0–11秒　中景 · 缓慢推进，蒋三闻声侧头，眉头收紧。");
    expect(beats[0].endSecond).toBe(4);
  });

  it("groups fast cues while preserving every gesture, effect and authored interval", () => {
    const beats = Array.from({ length: 10 }, (_, index) => ({
      startSecond: index, endSecond: index + 1, camera: "跟拍", action: "沈青走下第" + (index + 1) + "级台阶",
    }));
    const text = initialVideoPrompt({ ...scene, durationSeconds: 10, beats, effects: ["尘土落定。"] });
    expect(text.match(/^\d+–\d+秒/gmu)).toEqual(["0–2秒", "2–4秒", "4–6秒", "6–10秒"]);
    for (const { action } of beats) expect(text).toContain(action);
    expect(text.endsWith("尘土落定。")).toBe(true);
    expect(beats[0].endSecond).toBe(1);
  });

  it("restores subject omissions only with direct, unambiguous evidence", () => {
    const cast = ["沈青", "蒋三"];
    expect(restoreActionSubject("脸色沉下来", cast, "蒋三脸色沉下来。沈青握住剑柄。")).toBe("蒋三脸色沉下来");
    expect(restoreActionSubject("手按剑柄", cast, "沈青的手按剑柄，蒋三转身。")).toBe("沈青的手按剑柄");
    expect(restoreActionSubject("手按剑柄", cast, "沈青手按剑柄。蒋三手按剑柄。")).toBe("手按剑柄");
    expect(restoreActionSubject("手按剑柄", cast, "沈青和蒋三隔船对视。")).toBe("手按剑柄");
    expect(restoreActionSubject("手按剑柄", cast, "沈青挡住蒋三手按剑柄的动作。")).toBe("手按剑柄");
  });
});
