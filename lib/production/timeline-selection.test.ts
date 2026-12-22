import { describe, expect, it } from "vitest";
import { assertTimelineRenderBehavior } from "@/lib/quality/behavior-guards";
import { normalizeRenderSpecification } from "@/lib/providers/local/render-spec";
import { adoptedVideoTracks, projectSubtitleCues, selectAdoptedClips } from "./timeline-selection";

const panels = [
  { id: "b", panelIndex: 1, durationSeconds: 2, videoAssetId: "video-b", lipSyncAssetId: "lip-b", videoSegments: [] },
  { id: "a", panelIndex: 0, durationSeconds: 6, videoAssetId: "old", lipSyncAssetId: "old-lip",
    videoSegments: [
      { id: "a2", segmentIndex: 1, videoAssetId: "video-2", durationSeconds: 4 },
      { id: "a1", segmentIndex: 0, videoAssetId: "video-1", durationSeconds: 2 },
    ] },
  { id: "c", panelIndex: 2, durationSeconds: 1, videoAssetId: null, lipSyncAssetId: null, videoSegments: [] },
];

describe("adopted video cut", () => {
  it("uses episode order, not click order, keeps multiple clips and uses lip sync only for whole shots", () => {
    expect(adoptedVideoTracks(panels).map(item => item.id)).toEqual(["a1", "a2", "b", "c"]);
    const { timeline } = selectAdoptedClips(panels, [
      { id: "b", assetId: "lip-b" }, { id: "a2", assetId: "video-2" }, { id: "a1", assetId: "video-1" },
    ]);
    expect(timeline.duration).toEqual(8);
    expect(timeline.tracks).toMatchObject([
      { id: "a1", panelId: "a", shotIndex: 0, start: 0, lipSyncAssetId: null },
      { id: "a2", panelId: "a", shotIndex: 0, start: 2, lipSyncAssetId: null },
      { id: "b", panelId: "b", shotIndex: 1, start: 6, lipSyncAssetId: "lip-b" },
    ]);
  });
  it("rejects duplicate, unadopted, stale, and foreign clips instead of skipping or substituting them", () => {
    for (const item of [
      { id: "a", assetId: "old" }, { id: "b", assetId: "video-b" },
      { id: "other", assetId: "video-2" }, { id: "c", assetId: "image" },
      { id: "a2", assetId: "video-2" },
    ]) expect(() => selectAdoptedClips(panels, [item, { id: "a2", assetId: "video-2" }])).toThrow("视频已变更");
  });
  it("uses the same cuts for post audio and subtitles, dropping cues outside selected clips", () => {
    const { timeline, cut } = selectAdoptedClips(panels, [
      { id: "a1", assetId: "video-1" }, { id: "b", assetId: "lip-b" },
    ]);
    expect(timeline.duration).toBe(4);
    expect(cut?.ranges).toEqual([{ start: 0, end: 2 }, { start: 6, end: 8 }]);
    const cues = [0, 3, 6].map((start, index) => ({ id: String(index), speaker: "A", start, end: start + 1, text: "好", index }));
    expect(projectSubtitleCues(cues, cut!.ranges)).toMatchObject([
      { id: "0", start: 0, end: 1 }, { id: "2", start: 2, end: 3 },
    ]);
  });
});

describe("timeline segment identity", () => {
  const specification = normalizeRenderSpecification({});
  const clip = { panelIndex: 3, storageKey: "a.mp4" };
  const part = { ...clip, segmentId: "one" };
  it("accepts different segments of one panel but rejects replaying the same segment or panel", () => {
    expect(() => assertTimelineRenderBehavior({ specification, segments: [part, { ...part, segmentId: "two" }] })).not.toThrow();
    for (const segments of [[clip, clip], [part, part], [clip, part], [part, clip]]) {
      expect(() => assertTimelineRenderBehavior({ specification, segments })).toThrow("TIMELINE_RENDER_PANEL_DUPLICATE:3");
    }
  });
});
