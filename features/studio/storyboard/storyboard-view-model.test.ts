import { describe, expect, it } from "vitest";

import type { StoryboardContinuityIssue } from "@/lib/novel/continuity-store";

import type { StudioStoryboardPanel } from "../types";
import { applyPanelDraft, toDraft } from "./panel-editor-draft";
import {
  getPanelContinuityIssues,
  sceneShotTarget,
  insertSceneShot,
  mergeStoryboardPanelWithNext,
  replaceStoryboardPanel,
  sourceSpeechLines,
  storyboardPacing,
  splitStoryboardPanel,
  storyboardMergeIssue,
  storyboardSplitIssue,
} from "./storyboard-view-model";

describe("storyboard view model", () => {
  it("counts covered scenes and playable beats and locates camera-only spans without editing the board", () => {
    const panels = [
      createPanel({ sceneNumber: 0, locationName: "走廊", durationSeconds: 14, motionBeats: [
        { startSecond: 0, endSecond: 5, action: "近景，低机位从门口拍" },
        { startSecond: 5, endSecond: 9, action: "人影闪过" },
        { startSecond: 9, endSecond: 14, action: "中近景，侧逆光" },
      ] }),
      createPanel({ id: "b", sceneNumber: 0, durationSeconds: 8, motionBeats: [{ action: "特写，手指与门锁" }] }),
      createPanel({ id: "c", sceneNumber: 1, locationName: "走廊", durationSeconds: 8, motionBeats: [{ action: "门关上" }] }),
    ];
    const original = structuredClone(panels);
    const pacing = storyboardPacing(panels, 30, "zh-CN");
    expect(pacing.counts).toBe("2 场 · 3 段视频 · 3 个动作节拍");
    expect([...pacing.warnings.keys()]).toEqual(["panel-1"]);
    expect(pacing.warnings.get("panel-1")).toContain("0–5 秒、9–14 秒");
    expect(pacing.gap).toBeNull();
    expect(panels).toEqual(original);
  });

  it("keeps uncertain counts and durations out of incomplete or manually added shots", () => {
    const legacy = createPanel({ clipId: "a", sceneNumber: 0, durationSeconds: 6 });
    const other = createPanel({ id: "b", clipId: "a" });
    const unlinked = createPanel({ id: "c", clipId: null });
    expect(storyboardPacing([legacy, other], 90, "zh-CN").counts).toBe("1 场 · 2 段视频");
    const partial = storyboardPacing([legacy, other, unlinked], 90, "zh-CN");
    expect(partial.counts).toBe("3 段视频");
    expect(partial.missingDurations).toBe(2);
    expect(partial.gap).toBeNull();
    expect(storyboardPacing([], 90, "zh-CN").gap).toBeNull();
    expect(storyboardPacing([legacy], 90, "zh-CN").gap).toContain("还差 84 秒");
    expect(storyboardPacing([legacy], 8, "zh-CN").gap).toBeNull();
  });

  it("does not mistake a two-second rounding difference for a pacing problem", () => {
    const panels = Array.from({ length: 11 }, (_, i) => createPanel({
      id: String(i), durationSeconds: 8, motionBeats: [{ action: "Medium shot, the lantern flickers." }],
    }));
    const pacing = storyboardPacing(panels, 90, "en");
    expect(pacing.counts).toBe("1 scene · 11 video segments · 11 action beats");
    expect(pacing.durationSeconds).toBe(88);
    expect(pacing.gap).toBeNull();
    expect(pacing.warnings.size).toBe(0);
    expect(storyboardPacing([createPanel({ motionBeats: [{ action: "Close-up, low angle" }] })], 90, "en")
      .warnings.get("panel-1")).toContain("camera");
  });

  it("locates the first linked shot, preserves a selection within that scene, and never borrows another scene", () => {
    const scene = { storyboardPanels: [8, 9, 10, 11, 12].map(panelIndex => ({ panelIndex, id: "p" + panelIndex })) };
    expect(sceneShotTarget(scene)).toEqual({ id: "p8", range: "09–13" });
    expect(sceneShotTarget(scene, "p10")?.id).toBe("p10");
    expect(sceneShotTarget(scene, "old-episode")?.id).toBe("p8");
    expect(sceneShotTarget({ storyboardPanels: [] }, "p8")).toBeNull();
    expect(sceneShotTarget({ storyboardPanels: [scene.storyboardPanels[1], scene.storyboardPanels[3]] })?.range).toBe("10, 12");
  });

  it("inserts a missing scene before later shots without replacing or duplicating them", () => {
    const scene = { id: "b", clipIndex: 1, locations: ["堂屋"], characters: ["阿青"], props: ["伞"] };
    const clips = [{ id: "a", clipIndex: 0 }, scene, { id: "c", clipIndex: 2 }];
    const panels = [createPanel({ id: "one", clipId: "a", panelIndex: 0 }),
      createPanel({ id: "two", clipId: "c", panelIndex: 1, videoAssetId: "keep" })];
    expect(insertSceneShot(panels, clips, scene, "推门", 4)).toMatchObject([
      { id: "one", panelIndex: 0 },
      { clipId: "b", clipPanelIndex: 0, panelIndex: 1, locationName: "堂屋", videoPrompt: "推门", durationSeconds: 4 },
      { id: "two", panelIndex: 2, videoAssetId: "keep" },
    ]);
    expect(insertSceneShot(panels, clips, { ...scene, id: "a" }, "duplicate", 6)).toBeNull();
    expect(panels[1].panelIndex).toBe(1);
  });

  it("matches clip-local continuity issues to the persisted panel identity", () => {
    const panel = createPanel({ clipId: "clip-1", clipPanelIndex: 2 });
    const issues: StoryboardContinuityIssue[] = [
      issue("clip-1", 2),
      issue("clip-1", 1),
      issue("clip-2", 2),
    ];

    expect(getPanelContinuityIssues(panel, issues)).toEqual([issues[0]]);
  });

  it("replaces only the edited panel", () => {
    const first = createPanel({ id: "panel-1" });
    const second = createPanel({ id: "panel-2", panelIndex: 1 });
    const edited = { ...second, description: "Updated" };

    expect(replaceStoryboardPanel([first, second], edited)).toEqual([
      first,
      edited,
    ]);
  });

  it("splits lip-sync text exactly and keeps global panel order", () => {
    const panel = createPanel({
      durationSeconds: 6,
      speakingCharacter: "甲",
      lipSyncText: "先把药拿来，再扶父亲坐好。",
      startState: { hands: "空手" },
      endState: { hands: "扶住父亲" },
      motionBeats: [
        { startSecond: 0, endSecond: 6, action: "说话", camera: "固定" },
      ],
    });
    const split = splitStoryboardPanel([panel], panel.id);

    expect(split).toHaveLength(2);
    expect(split?.map((item) => item.lipSyncText).join("")).toBe(
      panel.lipSyncText,
    );
    expect(split?.map((item) => item.panelIndex)).toEqual([0, 1]);
  });

  it("keeps linked speech, acting extras, source evidence and review notes when editing other fields", () => {
    const dialogueLedger = [
      { sourceId: "s1", speaker: "甲", content: "走吗？", delivery: "dialogue" },
      { sourceId: "s2", speaker: "乙", content: "走。", delivery: "inner_monologue" },
      { sourceId: "s3", speaker: "甲", content: "走吗？", delivery: "dialogue" },
    ];
    const block = "【声音与台词】\n甲：走吗？\n乙：走。\n甲：走吗？\n【声音与台词结束】";
    const panel = createPanel({
      characters: ["甲", "乙"], worldContext: { dialogueLedger, source: "story-package", evidence: ["抬头，停顿"] },
      actingNotes: { sourceUnitIds: ["s1", "s2", "s3"], directorReview: { summary: "调整机位" },
        characters: [{ name: "乙", direction: "画外", emotion: "平静" }] },
      photographyRules: JSON.stringify({ camera: "平视", lens: "35mm" }),
      startState: { hands: "捧书", keys: [1, 2] },
      voiceoverText: "走。", lipSyncText: "走吗？\n走吗？", speakingCharacter: "甲",
      videoPrompt: "两人站在桌旁。\n" + block,
    });
    const draft = toDraft(panel);
    expect(draft.videoPrompt).toBe("两人站在桌旁。");
    expect(applyPanelDraft(panel, draft)).toEqual(panel);
    draft.actingDirections["乙"].emotion = "惊讶";
    const edited = applyPanelDraft(panel, {
      ...draft, worldRealm: "山林", subtitleText: "字幕", startHands: "放下书", lighting: "夜色",
      videoPrompt: "乙回头。", speakingCharacter: "丙", lipSyncText: "错误覆盖", voiceoverText: "",
    });
    expect(edited.worldContext).toEqual({ ...panel.worldContext, realm: "山林" });
    expect(edited.actingNotes).toEqual({ ...panel.actingNotes,
      characters: [{ name: "乙", direction: "画外", emotion: "惊讶" }] });
    expect(edited.startState).toEqual({ hands: "放下书", keys: [1, 2] });
    expect(JSON.parse(edited.photographyRules!)).toEqual({ camera: "平视", lens: "35mm", lighting: "夜色" });
    expect(edited.videoPrompt).toBe("乙回头。\n" + block);
    expect(sourceSpeechLines(edited)).toEqual(dialogueLedger.map(({ speaker, content, delivery }) => ({ speaker, content, delivery })));
    expect(edited).toMatchObject({ subtitleText: "字幕", speakingCharacter: "甲", lipSyncText: panel.lipSyncText, voiceoverText: "走。" });
  });

  it("keeps source speech anchored when splitting or merging would orphan formal voice lines", () => {
    const first = createPanel({ durationSeconds: 4 });
    const second = createPanel({ id: "two", durationSeconds: 5, worldContext: { dialogueLedger: [
      { speaker: "甲", content: "好。", sourceId: "s1" }, { speaker: "乙", content: "好。", sourceId: "s2" },
    ] } });
    expect(storyboardSplitIssue(second, "zh-CN")).toContain("配音错位");
    expect(splitStoryboardPanel([first, second], second.id)).toBeNull();
    expect(storyboardMergeIssue([first, second], first.id, "en")).toContain("voices");
    expect(mergeStoryboardPanelWithNext([first, second], first.id)).toBeNull();
    expect(mergeStoryboardPanelWithNext([second, first], second.id)).toBeNull();
    expect(sourceSpeechLines({ ...first, lipSyncText: "是。", speakingCharacter: "甲",
      actingNotes: { sourceSpeech: { sourceId: "s0" } } })).toEqual([{ speaker: "甲", delivery: "dialogue", content: "是。" }]);
  });

  it("edits and splits a hand-written shot with no clip and preserves fractional timing and subtitles", () => {
    const panel = createPanel({ clipId: null, clipPanelIndex: null, durationSeconds: 5.5, srtStart: 7, srtEnd: 12.5,
      worldContext: { dialogueLedger: [] }, subtitleText: "先停下，等一等。" });
    const edited = applyPanelDraft(panel, { ...toDraft(panel), speakingCharacter: "我", lipSyncText: "先停下，等一等。" });
    expect(storyboardSplitIssue(edited, "zh-CN")).toBeNull();
    const parts = splitStoryboardPanel([edited], edited.id)!;
    expect(parts.map(item => item.clipPanelIndex)).toEqual([null, null]);
    expect(parts.map(item => item.durationSeconds)).toEqual([2, 3.5]);
    expect(parts.map(item => item.subtitleText)).toEqual(["先停下，", "等一等。"]);
    expect(parts[0].srtEnd).toBe(parts[1].srtStart);
    expect(storyboardMergeIssue(parts, parts[0].id, "zh-CN")).toBeNull();
    const merged = mergeStoryboardPanelWithNext(parts, parts[0].id)!;
    expect(merged[0]).toMatchObject({ clipId: null, clipPanelIndex: null, durationSeconds: 5.5,
      srtStart: 7, srtEnd: 12.5, speakingCharacter: "我", lipSyncText: edited.lipSyncText, subtitleText: panel.subtitleText });
  });

  it("explains legacy speaker conflicts and keeps the speaking turn across a silent cut", () => {
    const first = createPanel({ durationSeconds: 4 });
    const second = createPanel({ id: "two", durationSeconds: 5, speakingCharacter: "甲", lipSyncText: "好。" });
    expect(mergeStoryboardPanelWithNext([first, second], first.id)?.[0])
      .toMatchObject({ speakingCharacter: "甲", lipSyncText: "好。" });
    expect(storyboardMergeIssue([{ ...first, speakingCharacter: "乙", lipSyncText: "好。" }, second], first.id, "zh-CN"))
      .toContain("口型角色不同");
  });

  it("merges adjacent compatible shots and restores exact lip-sync text", () => {
    const first = createPanel({
      durationSeconds: 3,
      sceneNumber: 0,
      speakingCharacter: "甲",
      lipSyncText: "先把药拿来，",
    });
    const second = createPanel({
      id: "panel-2",
      panelIndex: 1,
      clipPanelIndex: 1,
      durationSeconds: 3,
      sceneNumber: 0,
      speakingCharacter: "甲",
      lipSyncText: "再扶父亲坐好。",
    });
    const merged = mergeStoryboardPanelWithNext([first, second], first.id);

    expect(merged).toHaveLength(1);
    expect(merged?.[0]).toMatchObject({
      durationSeconds: 6,
      lipSyncText: "先把药拿来，再扶父亲坐好。",
    });
  });

  it("splits and re-merges VFX and SFX cues without losing their timing", () => {
    const panel = createPanel({
      durationSeconds: 6,
      vfxCues: [
        { atSecond: 1, phase: "charge", description: "蓄力" },
        { atSecond: 4, phase: "impact", description: "命中" },
      ],
      sfxCues: [
        { startSecond: 2, endSecond: 5, type: "energy", description: "能量持续" },
      ],
    });
    const split = splitStoryboardPanel([panel], panel.id);
    expect(split?.[0].vfxCues).toHaveLength(1);
    expect(split?.[1].vfxCues[0]).toMatchObject({ atSecond: 1 });
    expect(split?.[0].sfxCues[0]).toMatchObject({ startSecond: 2, endSecond: 3 });
    expect(split?.[1].sfxCues[0]).toMatchObject({ startSecond: 0, endSecond: 2 });

    const merged = split && mergeStoryboardPanelWithNext(split, split[0].id);
    expect(merged?.[0].vfxCues.map((cue) => cue.atSecond)).toEqual([1, 4]);
    expect(merged?.[0].sfxCues).toHaveLength(2);
  });
});

function issue(
  clipId: string,
  panelIndex: number,
): StoryboardContinuityIssue {
  return {
    clipId,
    code: "TEST",
    severity: "warning",
    panelIndex,
    entityType: null,
    entityName: null,
    message: "Issue",
    suggestedFix: null,
  };
}

function createPanel(
  input: Partial<StudioStoryboardPanel> = {},
): StudioStoryboardPanel {
  return {
    id: "panel-1",
    storyboardId: "storyboard-1",
    clipId: "clip-1",
    clipPanelIndex: 0,
    panelIndex: 0,
    shotType: null,
    cameraMove: null,
    description: null,
    locationName: null,
    characters: [],
    props: [],
    imagePrompt: null,
    videoPrompt: null,
    sourceEvidence: [],
    imageAssetId: null,
    videoAssetId: null,
    createdAt: "2026-08-26T00:00:00.000Z",
    updatedAt: "2026-08-26T00:00:00.000Z",
    ...input,
    videoSegments: input.videoSegments ?? [],
    sceneNumber: input.sceneNumber ?? null,
    speakingCharacter: input.speakingCharacter ?? null,
    lipSyncText: input.lipSyncText ?? null,
    voiceoverText: input.voiceoverText ?? null,
    startState: input.startState ?? {},
    endState: input.endState ?? {},
    motionBeats: input.motionBeats ?? [],
    worldContext: input.worldContext ?? {},
    vfxCues: input.vfxCues ?? [],
    sfxCues: input.sfxCues ?? [],
    lipSyncAssetId: input.lipSyncAssetId ?? null,
  };
}
