import { describe, expect, it, vi } from "vitest";
import type { Prisma } from "@prisma/client";
import { makePackage } from "./story-package-test-fixture";
import { projectShotRange } from "./project-shot-range";
import { planStoryShots, splitTurn, speechSeconds } from "./story-shot-plan";
import { buildShotDrafts } from "./story-package-production";

const range = { minDurationSeconds: 1, maxDurationSeconds: 10 };

describe("shot planning by selected video channel", () => {
  it("honours a project model, adapter ceilings and configured limits across channels", async () => {
    const findMany = vi.fn().mockResolvedValue([
      { protocol: "autodl-comfyui", models: [{ modelId: "minimax_h3_lightx2v_v5", capabilitiesJson: '{"maxDurationSeconds":30}' }] },
      { protocol: "volcengine-ark", models: [{ modelId: "seedance-2.0", capabilitiesJson: '{}' }] },
      { protocol: "openai-compatible", models: [
        { modelId: "grok-imagine-video", capabilitiesJson: '{}' },
        { modelId: "agnes-video-2.5-flash", capabilitiesJson: '{}' },
        { modelType: "video", modelId: "private-model", capabilitiesJson: '{"maxDurationSeconds":6,"minDurationSeconds":3}' },
      ] },
    ]);
    const tx = { channel: { findMany } } as unknown as Prisma.TransactionClient;
    expect(await projectShotRange(tx, "user")).toEqual(range);
    expect(await projectShotRange(tx, "user", "seedance-2.0")).toEqual({ ...range, maxDurationSeconds: 15 });
    expect(await projectShotRange(tx, "user", "agnes-video-2.5-flash")).toEqual({ minDurationSeconds: 4, maxDurationSeconds: 12 });
    expect(await projectShotRange(tx, "user", "private-model")).toEqual({ minDurationSeconds: 3, maxDurationSeconds: 6 });
    const grok = await projectShotRange(tx, "user", "grok-imagine-video");
    expect(grok).toEqual({ minDurationSeconds: 6, maxDurationSeconds: 10, durationOptions: [6, 10] });
    const shots = planStoryShots(makePackage(), grok).flat();
    expect(shots.every(shot => grok.durationOptions!.includes(shot.duration))).toBe(true);
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ enabled: true }) }));
  });

  it.each([4, 6, 8, 10, 12, 15, 30])("keeps complete speech and valid local cues with a %is channel ceiling", maxDurationSeconds => {
    const story = makePackage();
    const scenes = story.firstEpisode.scenes.slice(0, 2);
    story.firstEpisode.scenes = scenes;
    for (const scene of scenes) {
      scene.durationSeconds = 31;
      scene.dialogue = [{ speaker: "阿青", line: "先检查门口的零件，再确认工具架上有没有备用的。上次用过的钥匙还在吗？" },
        { speaker: "阿青", line: "还在。" }, { speaker: "阿青", line: "还在。" }];
      const design = scene.productionDesign!;
      design.motionBeats = Array.from({ length: 8 }, (_, i) => ({
        startSecond: i * 31 / 8, endSecond: (i+1) * 31 / 8, action: "阿青检查第" + i + "号抽屉。", camera: "推近",
      }));
      design.sfxCues = [{ startSecond: 0, endSecond: 31, category: "脚步", description: "木板声", evidence: ["木地板"] }];
      design.vfxCues = [{ atSecond: 31, category: "火光", description: "火星", evidence: ["炉"] }];
      scene.videoPrompt = "参考图槽位（待绑定） 0至2.999秒 第2句 原始整场提示";
    }
    const draft = buildShotDrafts(story, "package", { ...range, maxDurationSeconds });
    let elapsed = 0, index = 0;
    for (const [i, shots] of draft.entries()) {
      expect(shots.length).toBeGreaterThan(1);
      expect(shots.flatMap(s => s.dialogueLines.map(line => line.content)).join("")).toBe(scenes[i].dialogue.map(line => line.line).join(""));
      expect(shots.flatMap(s => JSON.parse(s.panel.vfxCuesJson))).toHaveLength(1);
      for (const [local, {panel, dialogueLines}] of shots.entries()) {
        expect(panel.panelIndex).toBe(index++);
        expect(panel.clipPanelIndex).toBe(local);
        expect(panel.srtStart).toBe(elapsed);
        elapsed += panel.durationSeconds;
        expect(panel.srtEnd).toBe(elapsed);
        expect(panel.durationSeconds).toBeLessThanOrEqual(Math.min(maxDurationSeconds, 15));
        expect(dialogueLines.reduce((n,l) => n + speechSeconds(l.content), 0)).toBeLessThanOrEqual(panel.durationSeconds + 0.001);
        expect(panel.videoPrompt).not.toMatch(/待绑定|原始整场|第2句|\d+\.\d+秒/);
        const ranges = Array.from(panel.videoPrompt.matchAll(/^(\d+)–(\d+)秒/gmu));
        expect(ranges.length).toBeGreaterThan(0);
        expect(ranges.length).toBeLessThanOrEqual(4);
        expect(Number(ranges.at(-1)![2])).toBe(panel.durationSeconds);
        for (const [i, match] of ranges.entries()) {
          expect(Number(match[1])).toBe(Number(ranges[i - 1]?.[2] ?? 0));
          expect(Number(match[2])).toBeGreaterThan(Number(match[1]));
        }
        const beats = JSON.parse(panel.motionBeatsJson);
        if (beats.length === 1) expect(ranges).toHaveLength(1);
        if (beats.length > 1 && panel.durationSeconds >= 10) expect(ranges.length).toBeGreaterThan(1);
        for (const beat of beats) expect(panel.videoPrompt).toContain(beat.action.replace(/[。.]$/u, ""));
        expect(beats[0].startSecond).toBe(0);
        expect(beats.at(-1).endSecond).toBe(panel.durationSeconds);
        expect(JSON.parse(panel.sfxCuesJson)[0]).toMatchObject({ startSecond: 0, endSecond: panel.durationSeconds });
      }
    }
    expect(elapsed).toBe(62);
  });

  it("adds shot-specific project props to the numbered reference slots", () => {
    const story = makePackage();
    const [scene] = story.firstEpisode.scenes;
    story.firstEpisode.scenes = [scene];
    story.props = ["刀", "面", "信纸与信封"].map(name => ({ ...story.props[0], name }));
    scene.props = ["信纸与信封", "面"];
    scene.durationSeconds = 6;
    scene.dialogue = [];
    scene.productionDesign!.motionBeats = [
      { startSecond: 0, endSecond: 6, action: "蒙面的阿青把刀收回，拿起信封。", camera: "面部特写" },
    ];
    const [[shot]] = planStoryShots(story, range);
    expect(shot.props).toEqual(["信纸与信封", "刀"]);
    expect(shot.slots.map(({ name, number }) => [number, name]))
      .toEqual([[1, "阿青"], [2, "信纸与信封"], [3, "刀"], [4, "修理铺"]]);
  });

  it("does not attach a prop or indoor reference carried over from a different set", () => {
    const story = makePackage();
    const scene = story.firstEpisode.scenes[0];
    scene.location = "外门杂货铺";
    scene.props = ["陶罐"];
    scene.imageReferenceSlots.push({ number: 4, kind: "prop", name: "陶罐" });
    for (const shot of planStoryShots(story, range)[0]) {
      expect(shot.props).toEqual([]);
      expect(shot.slots.map(slot => slot.name)).toEqual(["阿青"]);
    }
  });

  it.each([12, 19, 23, 31, 36])("does not lose the tail of a sparse %is scene or play its ending early", durationSeconds => {
    const story = makePackage();
    const scene = story.firstEpisode.scenes[0];
    Object.assign(scene, { durationSeconds, dialogue: [], productionDesign: undefined, action: "缓慢打开木门。", endState: "走出院落。" });
    story.firstEpisode.scenes = [scene];
    const [shots] = planStoryShots(story, range);
    expect(shots.reduce((n,s) => n + s.duration, 0)).toBe(durationSeconds);
    for (const shot of shots) {
      expect(shot.characters).toEqual(["阿青"]);
      expect(shot.props).toEqual(["旧零件"]);
      expect(shot.videoPrompt).not.toContain("走出院落");
    }
  });

  it("preserves punctuation, repeated phrases, and spaces across a long turn", () => {
    const content = "再等一等， 再等一等。How long will it take? 等到门开。";
    const parts = splitTurn({ content }, 2);
    expect(parts.length).toBeGreaterThan(2);
    expect(parts.map(p => p.content).join("")).toBe(content);
    expect(parts.every(p => speechSeconds(p.content) <= 2)).toBe(true);
  });
});
