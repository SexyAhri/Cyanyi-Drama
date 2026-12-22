import { describe, expect, it } from "vitest";
import { DEFAULT_SOUND_POLICY } from "@/lib/production-configuration/contract";
import { lockVideoAudioPerformance } from "./director-prompt-locks";

import {
  planVideoSegments,
  resolveVideoModelLimits,
} from "./video-segment-plan";

describe("video segment planning", () => {
  it("uses the same fixed options as the adapter for switched and longer shots", () => {
    const limits = resolveVideoModelLimits({ protocol: "openai-compatible", model: "grok-imagine-video" });
    expect(limits.durationOptions).toEqual([6, 10]);
    const plan = (durationSeconds: number) => planVideoSegments({ ...limits, durationSeconds, prompt: "抬头。转身。" });
    expect(plan(8).map(s => s.durationSeconds)).toEqual([10]);
    expect(plan(16).map(s => s.durationSeconds)).toEqual([10, 6]);
    expect(plan(16)[1].endSeconds).toBe(16);
    const custom = resolveVideoModelLimits({ protocol: "openai-compatible", model: "other",
      capabilities: { durationOptions: [8, 4, 4, 6, -1], maxDurationSeconds: 7 } });
    expect(custom).toMatchObject({ maxDurationSeconds: 6, durationOptions: [4, 6] });
  });

  it("uses the configured AutoDL model duration and reference limits", () => {
    expect(
      resolveVideoModelLimits({
        model: "minimax_h3_lightx2v_v5_15s",
        protocol: "autodl-comfyui",
      }),
    ).toEqual({ maxDurationSeconds: 15, maxReferenceImages: 9 });
  });

  it("keeps a scene within the model limit as one unchanged prompt", () => {
    expect(
      planVideoSegments({
        action: "韩宇抬起铁石。",
        durationSeconds: 15,
        maxDurationSeconds: 15,
        prompt: "完整提示词",
      }),
    ).toEqual([
      {
        action: "韩宇抬起铁石。",
        durationSeconds: 15,
        endSeconds: 15,
        index: 0,
        prompt: "完整提示词",
        startSeconds: 0,
      },
    ]);
  });

  it("balances an overlong scene and assigns actions in narrative order", () => {
    const segments = planVideoSegments({
      action: "韩宇看向铁盒。韩子枫打开盒盖。古籍泛起微光。",
      durationSeconds: 18,
      maxDurationSeconds: 15,
      prompt: "从参考首帧 t=0 向前生成。\n唯一向前动作：完整动作\n仅生成静音视频。",
    });

    expect(segments.map((segment) => segment.durationSeconds)).toEqual([9, 9]);
    expect(segments.map((segment) => segment.action)).toEqual([
      "韩宇看向铁盒。韩子枫打开盒盖。",
      "古籍泛起微光。",
    ]);
    expect(segments[0].prompt).toContain("韩宇看向铁盒。韩子枫打开盒盖。");
    expect(segments[0].prompt).not.toContain("唯一向前动作：完整动作");
    expect(segments[0].prompt).not.toContain("古籍泛起微光");
    expect(segments[1].prompt).not.toMatch(/生成范围|不重复前段动作|韩宇看向铁盒|韩子枫打开盒盖/u);
  });

  it("groups crossing beats once and re-bases current time rows after a model change", () => {
    const prompt = "美式漫画，药渣房\n0–3秒　沈砚抬头。\n3–6秒　她停下。\n6–10秒　程五娘挥手。";
    const audio = { voiceLines: [
      { speaker: "沈砚", content: "谁？", delivery: "dialogue" },
      { speaker: "程五娘", content: "我。", delivery: "dialogue" },
    ] };
    const [a, b] = planVideoSegments({ durationSeconds: 10, maxDurationSeconds: 5, prompt, audio });
    expect(a.prompt).toContain("美式漫画，药渣房\n0–3秒　沈砚抬头。\n3–5秒　她停下。");
    expect(b.prompt).toContain("美式漫画，药渣房\n0–5秒　程五娘挥手。");
    expect(a.prompt).toContain("谁？");
    expect(a.prompt).not.toMatch(/程五娘|我。/u);
    expect(b.prompt).toContain("我。");
    expect(b.prompt).not.toMatch(/沈砚|停下|谁？/u);
    const [single] = planVideoSegments({ durationSeconds: 10, maxDurationSeconds: 10, prompt, audio });
    expect(single.prompt).toBe(lockVideoAudioPerformance(prompt, audio));
  });

  it("keeps the user's header, casts and timed effects while slicing an older inline timeline", () => {
    const [a, b] = planVideoSegments({
      durationSeconds: 10, maxDurationSeconds: 5,
      prompt: "手持近景，光从左侧照入。开场0至2.591秒：拨灰。2.591至5秒：停住。5至10秒：关门。",
      audio: { lipSyncText: "已替换的台词", soundPolicy: {
        ...DEFAULT_SOUND_POLICY, voiceProfiles: [{ speaker: "甲", language: "普通话", direction: "带鼻音" }],
        speechLines: [{ speaker: "甲", content: "等一等！", delivery: "dialogue", direction: "轻声", startSeconds: 6, endSeconds: 7 }],
        effectCues: [{ description: "门锁轻响", startSeconds: 8, endSeconds: 10 }],
      } },
    });
    for (const segment of [a, b]) {
      expect(segment.prompt).toContain("光从左侧照入");
      expect(segment.prompt).toContain("带鼻音");
      expect(segment.prompt).not.toMatch(/2\.591|已替换的台词|生成范围/u);
    }
    expect(a.prompt).not.toMatch(/门锁|等一等|关门/u);
    expect(b.prompt).not.toMatch(/拨灰|停住/u);
    expect(b.prompt).toContain("“等一等！”；时间 1秒–2秒；表演要求：轻声");
    expect(b.prompt).toContain("门锁轻响；时间 3秒–5秒");
  });

  it("distributes saved lines and preserves manually written actions without repeating a whole prompt", () => {
    const prompt = lockVideoAudioPerformance("0-2s She turns. 2-4s She leaves.", { voiceLines: [
      { speaker: "甲", content: "甲的原话", delivery: "dialogue" }, { speaker: "乙", content: "乙的原话", delivery: "dialogue" },
    ] });
    const [a, b] = planVideoSegments({ durationSeconds: 4, maxDurationSeconds: 2, prompt });
    expect(a.prompt).toContain("0–2s She turns.");
    expect(a.prompt).not.toMatch(/leaves|乙的原话/u);
    expect(b.prompt).toContain("0–2s She leaves.");
    expect(b.prompt).not.toMatch(/turns|甲的原话/u);
    const manual = planVideoSegments({ durationSeconds: 8, maxDurationSeconds: 4, prompt: "画风：水墨\n他靠近。她回头。", action: "旧动作。" });
    expect(manual.map(s => s.prompt)).toEqual(["画风：水墨\n他靠近。", "画风：水墨\n她回头。"]);
  });

  it("retains every original character when a single turn is longer than a request", () => {
    const content = "山后的桃树今年又开花了，我想去那里等你回来。";
    const segments = planVideoSegments({ durationSeconds: 8, maxDurationSeconds: 4,
      prompt: "山风吹过。她望向远方。", audio: { speakingCharacter: "甲", lipSyncText: content },
    });
    const parts = segments.map(s => s.prompt.match(/甲（对白）：“(.+?)”/u)?.[1]);
    expect(parts.every(Boolean)).toBe(true);
    expect(parts.join("")).toBe(content);
  });

  it("keeps consecutive identical in-line replies with their speakers, exactly once", () => {
    const rows = planVideoSegments({
      durationSeconds: 8, maxDurationSeconds: 4,
      prompt: "甲说：“好，走吧。”乙说：“好，走吧。”",
      audio: { voiceLines: ["甲", "乙"].map(speaker => ({ speaker, content: "好，走吧。", delivery: "dialogue" })) },
    });
    expect(rows[0].prompt).toContain("甲说：“好，走吧。”");
    expect(rows[1].prompt).toContain("乙说：“好，走吧。”");
    for (const row of rows) expect(row.prompt.match(/好，走吧。/gu)).toHaveLength(1);
  });
});
