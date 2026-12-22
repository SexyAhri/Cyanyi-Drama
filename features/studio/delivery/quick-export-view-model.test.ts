import { describe, expect, it } from "vitest";
import { createMediaTask } from "@/lib/media/task-contract";
import { quickRenderTargetId } from "@/lib/production/timeline-selection";
import type { ProjectMediaAsset, StudioStoryboardPanel } from "../types";
import { quickClipRows, quickClipTiming, quickOutputs, renderError } from "./quick-export-view-model";

const targetId = quickRenderTargetId("episode");
const historical: ProjectMediaAsset = {
  id: "previous", kind: "video", url: "/old.mp4", metadata: { panelCount: 2 },
  createdAt: "2026-12-01", taskStatus: "succeeded", mimeType: "video/mp4",
  sourceTargetType: "editor_render", sourceTargetId: targetId, references: [],
};

const shot: StudioStoryboardPanel = {
  id: "shot", panelIndex: 2, description: "Door opens", videoAssetId: "adopted",
  imageAssetId: "image", videoSegments: [], durationSeconds: 3, lipSyncAssetId: null,
  storyboardId: "board", clipId: null, clipPanelIndex: null, sceneNumber: 0, shotType: null,
  cameraMove: null, locationName: null, characters: [], props: [], imagePrompt: null,
  videoPrompt: "Door opens", speakingCharacter: null, lipSyncText: null, voiceoverText: null,
  startState: {}, endState: {}, worldContext: {}, motionBeats: [], vfxCues: [], sfxCues: [],
  sourceEvidence: [], createdAt: "", updatedAt: "",
};

describe("quick export workspace", () => {
  it("distinguishes playback length from the timeline and ignores sub-frame rounding", () => {
    expect(quickClipTiming(5, 3, false)).toBe("原片 3.0 秒 · 末帧停留 2.0 秒 · 成片 5.0 秒");
    expect(quickClipTiming(5, 7, true)).toBe("Source 7.0s · Trimmed to 5.0s");
    for (const source of [undefined, Infinity, 0, NaN, 4.98, 5.02]) {
      expect(quickClipTiming(5, source, true)).toBe("Export 5.0s");
    }
  });
  it("reports a failed encode without showing server commands and file paths", () => {
    const message = renderError("TIMELINE_RENDER_FFMPEG_FAILED:Command failed: /tmp/source.mp4", false);
    expect(message).toContain("重新合成");
    expect(message).not.toContain("source.mp4");
  });
  it("shows only the adopted video rather than the image or most recent video", () => {
    const rows = quickClipRows([shot], [
      { ...historical, id: "newer" }, { ...historical, id: "adopted" }, { ...historical, id: "image", kind: "image" },
    ]);
    expect(rows).toMatchObject([{ number: "03", asset: { id: "adopted" }, description: "Door opens", duration: 3 }]);
  });

  it("keeps an unselected upload, a failed segment and a missing shot distinct", () => {
    const upload = { ...historical, sourceTargetType: "storyboard_panel", sourceTargetId: shot.id };
    const task = createMediaTask({ id: "retry", kind: "video", provider: "local", protocol: "local",
      model: "test", targetType: "storyboard_panel", targetId: "split", request: {}, now: "2026-12-02" });
    const split = { ...shot, id: "split", panelIndex: 3, videoAssetId: null,
      videoSegments: [0, 1].map(index => ({
        id: "part-" + index, panelId: "split", taskId: index === 0 ? "ready" : "retry",
        segmentIndex: index, startSeconds: index * 3, endSeconds: (index + 1) * 3,
        durationSeconds: 3, prompt: "segment", action: null, model: "", mode: "",
        videoAssetId: null, createdAt: "", updatedAt: "",
      })),
    };
    const panels = [{ ...shot, videoAssetId: null }, split, { ...shot, id: "none", panelIndex: 4, videoAssetId: null }];
    const rows = quickClipRows(panels, [upload], [
      { ...task, id: "ready", status: "succeeded", output: [{ id: "new", kind: "video", url: "/new.mp4" }] },
      { ...task, status: "failed" },
    ]);
    expect(rows.map(row => [row.number, row.status, row.asset])).toEqual([
      ["03", "available", null], ["04.1", "available", null], ["04.2", "failed", null], ["05", "missing", null],
    ]);
    expect(quickClipRows([split], [], [task])[1].status).toBe("generating");
    expect(quickClipRows([shot], [])[0].status).toBe("unavailable");
  });

  it("merges completed live output with saved versions without duplicate or advanced renders", () => {
    const task = createMediaTask({ id: "render", kind: "video", provider: "local", protocol: "local", model: "local-ffmpeg",
      targetType: "editor_render", targetId, request: {}, now: "2026-12-02" });
    const results = quickOutputs([{ ...task, status: "succeeded", output: [{ id: "new", url: "/new.mp4", kind: "video" }] }], [
      historical, { ...historical, id: "advanced", sourceTargetId: "episode" },
      { ...historical, id: "new", url: "/new.mp4", createdAt: "2026-12-02" },
    ], targetId);
    expect(results.map(item => item.id)).toEqual(["new", "previous"]);
    expect(quickOutputs([{ ...task, status: "succeeded", output: [{ id: "another", url: "/other.mp4", kind: "video" }] }], [], targetId))
      .toMatchObject([{ id: "another", url: "/other.mp4" }]);
  });
});
