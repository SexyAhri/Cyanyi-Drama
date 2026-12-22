import { describe, expect, it } from "vitest";
import { lockVideoAudioPerformance } from "./director-prompt-locks";
import { DEFAULT_SOUND_POLICY } from "@/lib/production-configuration/contract";

describe("video sound contract", () => {
  it("removes disabled speech requirements when recompiling a prior prompt", () => {
    const initial = lockVideoAudioPerformance("镜头推近。", { voiceLines: [{ speaker: "甲", content: "对白内容", delivery: "dialogue" }, { speaker: "乙", content: "心声内容", delivery: "inner_monologue" }] });
    const updated = lockVideoAudioPerformance(initial, { soundPolicy: { ...DEFAULT_SOUND_POLICY, dialogue: false, music: "off" } });
    expect(updated).not.toContain("对白内容"); expect(updated).toContain("心声内容"); expect(updated).toContain("不生成对白"); expect(updated).toContain("不生成配乐");
    const silent = lockVideoAudioPerformance(initial, { soundPolicy: { ...DEFAULT_SOUND_POLICY, mode: "silent" } });
    expect(silent).not.toContain("逐字"); expect(silent).not.toContain("包含本镜已有");
  });
  it("preserves dialogue, character thoughts and narration with the right performance", () => {
    const prompt = lockVideoAudioPerformance("镜头推近。生成无声画面，不生成对白、旁白、字幕或水印。", {
      speakingCharacter: "甲", lipSyncText: "等我回来！",
      voiceLines: [
        { speaker: "甲", content: "等我回来！", delivery: "dialogue" },
        { speaker: "乙", content: "  他会回来吗？\n我不知道。", delivery: "inner_monologue" },
        { speaker: "旁白", content: "风声渐急。", delivery: "voiceover" },
      ],
    });
    expect(prompt).toContain("镜头推近。");
    expect(prompt).not.toContain("无声");
    expect(prompt.match(/等我回来！/gu)).toHaveLength(1);
    expect(prompt).toContain("乙（心声）");
    expect(prompt).toContain("  他会回来吗？\n我不知道。");
    expect(prompt).toContain("旁白：“风声渐急。”");
    expect(prompt).toContain("仅对白者对口型");
    expect(prompt).toContain("不生成字幕");
  });

  it("does not mutate silent actions or quoted dialogue and is idempotent", () => {
    const input = { speakingCharacter: "甲", lipSyncText: "不生成可辨识人声。" };
    const prompt = lockVideoAudioPerformance("甲无声地走入房间。甲说：“不生成可辨识人声。”\n仅生成静音视频。", input);
    expect(prompt).toContain("甲无声地走入房间。");
    expect(prompt).toContain("甲说：“不生成可辨识人声。”");
    expect(prompt.match(/不生成可辨识人声/gu)).toHaveLength(1);
    expect(prompt).not.toContain("仅生成静音视频");
    expect(lockVideoAudioPerformance(prompt, input)).toBe(prompt);
  });

  it("generates scene sound without inventing dialogue for a non-speaking shot", () => {
    const prompt = lockVideoAudioPerformance("雨落在屋檐上。");
    expect(prompt).toContain("环境声、音效");
    expect(prompt).not.toContain("逐字说出");
    expect(prompt).not.toContain("逐字朗读");
  });

  it("keeps approved speech in a standalone compiled prompt and refreshes its delivery from voice records", () => {
    const initial = lockVideoAudioPerformance("镜头推近。", { voiceoverText: "我会回来。" });
    expect(lockVideoAudioPerformance(initial)).toBe(initial);
    const updated = lockVideoAudioPerformance(initial, { voiceLines: [{ speaker: "甲", content: "我会回来。", delivery: "inner_monologue" }] });
    expect(updated.match(/我会回来。/gu)).toHaveLength(1);
    expect(updated).toContain("甲（心声）");
    expect(updated).not.toContain("画外音以画外音／旁白");
  });

  it("states shared audio direction once and preserves approved repetitions and user settings", () => {
    const voiceLines = ["甲", "乙", "甲"].map(speaker => ({ speaker, content: "等等。", delivery: "dialogue" }));
    const prompt = lockVideoAudioPerformance("镜头推近。", { voiceLines, soundPolicy: {
      ...DEFAULT_SOUND_POLICY, voiceDirection: "声音轻柔", ambienceDirection: "屋外风声",
      effects: false, effectsDirection: "门轴声", music: "post", musicDirection: "弦乐", subtitles: "model",
    } });
    expect(prompt.match(/等等。/gu)).toHaveLength(3);
    expect(prompt.match(/口型/gu)).toHaveLength(1);
    expect(prompt).toContain("声音轻柔");
    expect(prompt).toContain("屋外风声");
    expect(prompt).toContain("仅为已有台词生成字幕");
    expect(prompt).not.toMatch(/门轴声|弦乐|切换机位/u);
  });

  it("recovers prior canvas speech in both legacy and compact formats", () => {
    const legacy = "镜头推近。\n【声音与台词】\n甲逐字说出原文对白一次：“原台词”。该角色口型与发声同步。\n【声音与台词结束】";
    const refreshed = lockVideoAudioPerformance(legacy, { locale: "en" });
    expect(refreshed).toContain("甲 (dialogue): “原台词”");
    expect(lockVideoAudioPerformance(refreshed, { locale: "en" })).toBe(refreshed);
  });

  it("retains narration between dialogue turns when reopening a compiled prompt", () => {
    const prompt = lockVideoAudioPerformance("镜头缓慢推进。", { voiceLines: [
      { speaker: "甲", delivery: "dialogue", content: "雨停了吗？" },
      { speaker: "旁白", delivery: "voiceover", content: "窗外响起雷声。" },
      { speaker: "乙", delivery: "dialogue", content: "还没。" },
    ] });
    expect(lockVideoAudioPerformance(prompt.replaceAll("\n", "\r\n"))).toBe(prompt);
  });

  it("recovers multiline approved dialogue when a saved canvas prompt is recompiled", () => {
    const initial = lockVideoAudioPerformance("镜头推近。", { lipSyncText: "第一句，\n第二句！" });
    const updated = lockVideoAudioPerformance(initial, { soundPolicy: { ...DEFAULT_SOUND_POLICY, dialogue: false } });
    expect(updated).not.toContain("第一句");
    expect(updated).not.toContain("第二句");
    expect(updated.match(/不生成对白/gu)).toHaveLength(1);
  });
});
