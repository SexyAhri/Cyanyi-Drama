import { describe, expect, it } from "vitest";

import type { MediaTask } from "@/lib/media/task-contract";

import type {
  ProjectMediaAsset,
  StudioModelOption,
  StudioStoryboardPanel,
} from "../types";
import {
  buildShotMediaCandidates,
  latestShotBatchProgress,
  latestPanelTasks,
  nextStoryboardPanel,
  shotCandidateSnapshot,
  shotDialogue,
  shotDurationChange,
  shotBatchState,
  canPairFrames,
  videoInputMode,
} from "./shot-view-model";

describe("shot view model", () => {
  it("uses the same mode for a single shot and a batch and checks paired frame support", () => {
    const bare = createPanel({ imageAssetId: null });
    const withFrame = createPanel({ imageAssetId: "frame", durationSeconds: 6 });
    const model = { maxReferenceImages: 2, maxDurationSeconds: 6 } as StudioModelOption;
    expect(videoInputMode([bare])).toBe("text");
    expect(videoInputMode([bare, withFrame], model)).toBe("mixed");
    expect(videoInputMode([withFrame], model)).toBe("reference");
    expect(videoInputMode([withFrame], { ...model, maxReferenceImages: 0 })).toBe("text");
    expect(videoInputMode([bare], { ...model, requiresReference: true })).toBe("reference");
    expect(canPairFrames(withFrame, bare, model)).toBe(false);
    expect(canPairFrames(withFrame, withFrame, model)).toBe(true);
    expect(canPairFrames(withFrame, withFrame, { ...model, maxReferenceImages: 1 })).toBe(false);
    expect(canPairFrames(withFrame, withFrame, { ...model, maxDurationSeconds: 5 })).toBe(false);
  });

  it("shows only timing changes, with the actual discrete slots and minimums", () => {
    const model = { maxDurationSeconds: 10, durationOptions: [6, 10] } as StudioModelOption;
    expect(shotDurationChange(6, model)).toBeNull();
    expect(shotDurationChange(7, model)).toEqual([10]);
    expect(shotDurationChange(16, model)).toEqual([10, 6]);
    expect(shotDurationChange(2, { ...model, durationOptions: undefined, minDurationSeconds: 4 })).toEqual([4]);
    expect(shotDurationChange(31, { ...model, durationOptions: undefined, maxDurationSeconds: 15 })).toEqual([11, 10, 10]);
    expect(shotDurationChange(10)).toBeNull();
  });
  it("fills only gaps across selected media, uploads, task outputs and automatic retries", () => {
    const panels = ["in-use", "unselected", "submitted", "active", "retry", "missing"].map(id =>
      createPanel({ id, imageAssetId: id === "in-use" ? "active-asset" : null }));
    const result = shotBatchState(panels, "image", [asset("a", "unselected")], [
      task("1", "submitted", "succeeded", "b"), task("2", "active", "running"),
      { ...task("3", "retry", "failed"), progressMessage: "Retrying task", error: { message: "timeout", retryable: true } },
    ]);
    expect(result.missing.map(p => p.id)).toEqual(["missing"]);
    expect(result.activePanelIds).toEqual(new Set(["active", "retry"]));
  });
  it("does not submit the entire shot again when some video segments succeeded", () => {
    const panel = createPanel({ videoSegments: [
      { videoAssetId: "seg-a" }, { videoAssetId: null },
    ] as StudioStoryboardPanel["videoSegments"] });
    const state = shotBatchState([panel], "video", [], []);
    expect(state.partial.has(panel.id)).toBe(true);
    expect(state.missing).toEqual([]);
  });
  it("displays all speakers in order without duplicating the legacy text", () => {
    const lines = [{ speaker: "甲", content: "到哪了？" }, { speaker: "乙", content: "到了。" }];
    const data = { speakingCharacter: "甲", lipSyncText: "到哪了？" };
    expect(shotDialogue(createPanel({ ...data, worldContext: { dialogueLedger: lines } }))).toEqual(lines);
    expect(shotDialogue(createPanel(data))).toEqual(lines.slice(0, 1));
  });
  it("exposes each saved result's frozen prompt, model, parameters, and configuration sources", () => {
    const candidate = buildShotMediaCandidates(
      createPanel({ imageAssetId: "asset-1" }),
      "image",
      [asset("asset-1", "panel-1")],
      [{
        ...task("task-1", "panel-1", "succeeded", "asset-1"),
        provider: "provider-a",
        model: "image-v2",
        request: {
          prompt: "Frozen image prompt",
          inputHash: "input-hash",
          configurationHash: "configuration-hash",
          ratio: "16:9",
          resolution: "1080p",
          productionConfiguration: {
            format: "production-configuration-v1",
            sources: [{ scopeKey: "project:project-1", version: 4 }],
          },
          referenceImages: [{ url: "https://private.test/signed" }],
        },
      }],
    )[0];

    expect(shotCandidateSnapshot(candidate)).toEqual({
      taskId: "task-1",
      provider: "provider-a",
      model: "image-v2",
      prompt: "Frozen image prompt",
      inputHash: "input-hash",
      configurationHash: "configuration-hash",
      configurationSources: [{ scopeKey: "project:project-1", version: 4 }],
      parameters: { ratio: "16:9", resolution: "1080p" },
    });
    expect(JSON.stringify(shotCandidateSnapshot(candidate))).not.toContain("private.test");
  });

  it("scopes candidates to the panel and marks the persisted baseline", () => {
    const panel = createPanel({ imageAssetId: "asset-1" });
    const candidates = buildShotMediaCandidates(
      panel,
      "image",
      [asset("asset-1", "panel-1"), asset("foreign", "panel-2")],
      [task("task-1", "panel-1", "succeeded", "asset-1")],
    );

    expect(candidates).toHaveLength(1);
    expect(candidates[0]).toMatchObject({
      assetId: "asset-1",
      selected: true,
      url: "https://media.test/asset-1.png",
    });
  });

  it("keeps a prior adopted result active beside a newer successful candidate", () => {
    const candidates = buildShotMediaCandidates(
      createPanel({ imageAssetId: "asset-old" }),
      "image",
      [asset("asset-old", "panel-1"), asset("asset-new", "panel-1")],
      [task("task-new", "panel-1", "succeeded", "asset-new")],
    );
    expect(candidates.find((candidate) => candidate.assetId === "asset-old")?.selected).toBe(true);
    expect(candidates.find((candidate) => candidate.assetId === "asset-new")?.selected).toBe(false);
  });

  it("hides empty completed tasks after their assets are deleted", () => {
    const candidates = buildShotMediaCandidates(
      createPanel(),
      "image",
      [],
      [
        task("deleted-output", "panel-1", "succeeded"),
        task("canceled", "panel-1", "canceled"),
        task("running", "panel-1", "running"),
        task("failed", "panel-1", "failed"),
      ],
    );

    expect(candidates.map((candidate) => candidate.id).sort()).toEqual([
      "failed",
      "running",
    ]);
  });

  it("labels pending video tasks with their persisted segment position", () => {
    const pendingTask = {
      ...task("video-task-2", "panel-1", "running"),
      kind: "video" as const,
    };
    const candidates = buildShotMediaCandidates(
      createPanel({
        videoSegments: [
          {
            id: "segment-1",
            panelId: "panel-1",
            taskId: "video-task-1",
            segmentIndex: 0,
            startSeconds: 0,
            endSeconds: 9,
            durationSeconds: 9,
            prompt: "First segment",
            action: null,
            model: "video-model",
            mode: "reference",
            videoAssetId: null,
            createdAt: "2026-08-26T02:00:00Z",
            updatedAt: "2026-08-26T02:00:00Z",
          },
          {
            id: "segment-2",
            panelId: "panel-1",
            taskId: "video-task-2",
            segmentIndex: 1,
            startSeconds: 9,
            endSeconds: 18,
            durationSeconds: 9,
            prompt: "Second segment",
            action: null,
            model: "video-model",
            mode: "reference",
            videoAssetId: null,
            createdAt: "2026-08-26T02:00:00Z",
            updatedAt: "2026-08-26T02:00:00Z",
          },
        ],
      }),
      "video",
      [],
      [pendingTask],
    );

    expect(candidates).toEqual([
      expect.objectContaining({
        id: "video-task-2",
        segmentIndex: 1,
        segmentCount: 2,
        status: "running",
      }),
    ]);
  });

  it("keeps only the latest task per selected panel for bulk controls", () => {
    const tasks = [
      task("old", "panel-1", "failed", undefined, "2026-08-26T01:00:00Z"),
      task("new", "panel-1", "running", undefined, "2026-08-26T02:00:00Z"),
      task("other", "panel-2", "failed", undefined, "2026-08-26T03:00:00Z"),
    ];

    expect(latestPanelTasks(["panel-1", "panel-2"], "image", tasks).map((item) => item.id)).toEqual([
      "other",
      "new",
    ]);
  });

  it("summarizes the latest batch without mixing unrelated episodes or kinds", () => {
    const make = (
      id: string,
      status: MediaTask["status"],
      batchId: string,
      createdAt: string,
      kind: MediaTask["kind"] = "image",
      episodeId = "episode-1",
    ): MediaTask => ({
      ...task(id, "panel-1", status, undefined, createdAt),
      batchId,
      episodeId,
      kind,
    });
    const tasks = [
      make("old-success", "succeeded", "storyboard_batch_old", "2026-08-26T01:00:00Z"),
      make("new-success", "succeeded", "storyboard_batch_new", "2026-08-26T02:00:00Z"),
      make("new-failure", "failed", "storyboard_batch_new", "2026-08-26T02:01:00Z"),
      make("new-pending", "running", "storyboard_batch_new", "2026-08-26T02:02:00Z"),
      {
        ...make("scheduled-retry", "failed", "storyboard_batch_new", "2026-08-26T02:02:30Z"),
        error: { message: "temporary timeout", retryable: true },
        progressMessage: "Retrying task",
      },
      make("foreign", "failed", "storyboard_batch_new", "2026-08-26T02:03:00Z", "image", "episode-2"),
      make("video", "failed", "storyboard_video_batch_new", "2026-08-26T02:04:00Z", "video"),
    ];

    expect(latestShotBatchProgress(tasks, "episode-1", "image")).toEqual({
      batchId: "storyboard_batch_new",
      kind: "image",
      succeeded: 1,
      failed: 1,
      pending: 2,
      canceled: 0,
      total: 4,
    });
    expect(latestShotBatchProgress(tasks, "episode-1", "video")?.failed).toBe(1);
    expect(latestShotBatchProgress([], "episode-1", "image")).toBeUndefined();
  });

  it("resolves only an explicitly linked next panel", () => {
    const first = createPanel({ linkedToNextPanel: true });
    const second = createPanel({ id: "panel-2", panelIndex: 1 });

    expect(nextStoryboardPanel(first, [second, first])?.id).toBe("panel-2");
    expect(nextStoryboardPanel({ ...first, linkedToNextPanel: false }, [first, second])).toBeUndefined();
  });
});

function asset(id: string, panelId: string): ProjectMediaAsset {
  return {
    id,
    kind: "image",
    url: `https://media.test/${id}.png`,
    mimeType: "image/png",
    metadata: {},
    references: [],
    sourceTargetId: panelId,
    sourceTargetType: "storyboard_panel",
    taskStatus: "succeeded",
    createdAt: "2026-08-26T02:00:00Z",
  };
}

function task(
  id: string,
  panelId: string,
  status: MediaTask["status"],
  assetId?: string,
  updatedAt = "2026-08-26T02:00:00Z",
): MediaTask {
  return {
    id,
    traceId: `${id}-trace`,
    spanId: `${id}-span`,
    projectId: "project-1",
    episodeId: "episode-1",
    targetType: "storyboard_panel",
    targetId: panelId,
    kind: "image",
    status,
    provider: "test",
    protocol: "openai-compatible",
    model: "test",
    request: {},
    output: assetId
      ? [{ id: assetId, kind: "image", url: `https://media.test/${assetId}.png` }]
      : undefined,
    retryCount: 0,
    maxRetries: 2,
    progress: status === "succeeded" ? 100 : 0,
    createdAt: updatedAt,
    updatedAt,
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
    createdAt: "2026-08-26T00:00:00Z",
    updatedAt: "2026-08-26T00:00:00Z",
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
