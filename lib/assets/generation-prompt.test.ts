import { describe, expect, it } from "vitest";
import { buildAssetGenerationPrompt, prepareAssetImagePrompt } from "./generation-prompt";
import { getProjectArtStyleDirective } from "@/lib/projects/art-style";
import type { AssetVisualProfile } from "./visual-profile";

const profile: AssetVisualProfile = {
  version: 1,
  source: "model",
  updatedAt: "2026-12-21",
  spec: {
    visualIdentity: "暖棕肤色，浓眉短须",
    shapeAndStructure: "壮实青年",
    surfaceAndStyling: "高束铜环发髻，赭红短袍",
    colorPalette: "赭红与深褐",
    lightingAndPresentation: "柔和侧光",
    signatureDetails: ["高束铜环发髻", "右手腕有烫痕"],
    consistencyRules: ["不可更换腰牌"],
    negativePrompt: "蓝衣",
    inferenceNotes: ["策划包 UUID v1"],
  },
};

describe("asset image prompts", () => {
  it("submits one style and compact visual anchors, with no narrative or tracking fields", () => {
    const prompt = buildAssetGenerationPrompt({
      kind: "character", name: "冯照", artStyle: "american-comic", visualProfile: profile,
      description: "他要争夺丹赛名次，与沈砚有旧怨。",
      details: { motivation: "争夺丹赛名次", imageReferenceSlot: 1, visualProfile: profile.spec },
    });
    const request = prepareAssetImagePrompt(prompt, "american-comic", {
      setting: "premodern_cultivation", evidence: ["灵草"],
    });
    expect(request).toContain("古代东方修炼世界");
    expect(request).toContain("全身三视图");
    expect(request).toContain("右手腕有烫痕");
    expect(request.match(/高束铜环发髻/g)).toHaveLength(1);
    expect(request.match(/美式漫画/g)).toHaveLength(1);
    expect(request).not.toMatch(/最高优先级|硬约束|丹赛|UUID|imageReferenceSlot|一致性|视觉身份/);
  });

  it("preserves custom art direction and edits at the request boundary", () => {
    const edited = "只画侧脸，留白处画两片落叶。\n不画全身。";
    const request = prepareAssetImagePrompt(edited, "custom:纸上淡彩", {
      setting: "custom", customDirective: "雨季的南洋", evidence: [],
    });
    expect(request).toBe("纸上淡彩\n" + edited + "\n雨季的南洋");
    expect(buildAssetGenerationPrompt({
      kind: "character", name: "冯照", visualProfile: { ...profile, source: "manual" },
    })).toContain("不可更换腰牌");
  });

  it("reuses a selected candidate without growing the prompt each time", () => {
    const input = { kind: "location" as const, name: "药渣房", description: "三座炉台", artStyle: "chinese-ink" };
    const prompt = buildAssetGenerationPrompt(input);
    expect(buildAssetGenerationPrompt({ ...input, visualDescription: prompt })).toBe(prompt);
  });

  it("keeps only the visual part of an older generated candidate", () => {
    const visualDescription = [getProjectArtStyleDirective("american-comic", "zh"),
      "角色名称：沈砚", "视觉设定：青布短衫", "角色描述：要修仙", "详细设定：", "voiceStyle：轻声"].join("\n");
    const prompt = buildAssetGenerationPrompt({
      kind: "character", name: "沈砚", artStyle: "american-comic", visualDescription,
    });
    expect(prompt).toContain("青布短衫");
    expect(prompt).not.toMatch(/最高优先级|voiceStyle|详细设定|要修仙/);
  });
});
