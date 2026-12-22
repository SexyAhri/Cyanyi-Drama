import { describe, expect, it } from "vitest";
import type { StudioStoryboardPanel, WorkspaceSnapshot } from "../types";
import { directorChecks } from "./director-warnings";

const snapshot = { readiness: { assets: { total: 5, adopted: 4 }, episodes: {
  first: { panels: 3, adoptedVideos: 1, voiceLines: 4, generatedVoices: 3, storyboard: true, storyboardApproved: false },
} } } as unknown as WorkspaceSnapshot;

describe("director checks", () => {
  it("reads the previous shot for continuity but only reports the selected shot", () => {
    const base = { sceneNumber: 1, locationName: "渡口", cameraMove: "固定", shotType: "中景",
      durationSeconds: 2, worldContext: {}, lipSyncText: "这件事等我回来再告诉你，现在你要先把钥匙交给他。" };
    const panels = [
      { ...base, panelIndex: 0, id: "a", endState: { props: "钥匙已交出" } },
      { ...base, panelIndex: 1, id: "b", startState: { props: "钥匙仍在手里" } },
    ] as unknown as StudioStoryboardPanel[];
    const findings = directorChecks({ snapshot, locale: "zh-CN", context: {
      stageId: "storyboard", episodeId: "first", selection: { kind: "panel", label: "镜头 02", id: "b" },
    } }, panels);
    expect(findings.map(f => f.panelId)).toEqual(["b", "b", "b"]);
    expect(findings.map(f => f.text)).toEqual([expect.stringContaining("台词预计"), expect.stringContaining("运镜"),
      expect.stringContaining("道具状态")]);
  });

  it("locates missing audio, video, and board review in the right episode", () => {
    const findings = directorChecks({ snapshot, locale: "zh-CN", context: { stageId: "delivery", episodeId: "first" } }, []);
    expect(findings.map(f => f.stage)).toEqual(["audio", "shots", "storyboard"]);
    expect(findings[1].text).toContain("2 个镜头");
    expect(directorChecks({ snapshot, locale: "zh-CN", context: { stageId: "delivery", episodeId: "other" } }, [])).toEqual([]);
    expect(directorChecks({ snapshot, locale: "zh-CN", context: { stageId: "assets", episodeId: "first" } }, [])[0].text)
      .toContain("1 个资产");
  });
});
