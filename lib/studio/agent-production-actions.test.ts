import { beforeEach, describe, expect, it, vi } from "vitest";
import { startEpisodeProductionWorkflow } from "./agent-production-actions";

const mocks = vi.hoisted(() => ({
  episode: vi.fn(),
  create: vi.fn(),
  enqueue: vi.fn(),
}));
vi.mock("@/lib/server/prisma", () => ({
  prisma: { episode: { findFirst: mocks.episode }, workflowRun: { findFirst: async () => null } },
}));
vi.mock("@/lib/episodes/provider", () => ({ resolveEpisodeTextProvider: vi.fn() }));
vi.mock("@/lib/workflow/store", () => ({ createOrReuseWorkflowRun: mocks.create }));
vi.mock("@/lib/queue/workflow-queue", () => ({ enqueueWorkflowJob: mocks.enqueue }));
vi.mock("@/lib/settings/runtime-store", () => ({
  loadUserRuntimeSettings: async () => ({ workflowStepMaxAttempts: 3 }),
}));
vi.mock("@/lib/production/story-package-production", () => ({}));
vi.mock("@/lib/production/story-package-generation", () => ({}));
vi.mock("@/lib/episodes/manuscript-analysis", () => ({}));
vi.mock("@/lib/assets/visual-design-workflow", () => ({}));

const input = {
  operation: "start_storyboard_generation", userId: "u", projectId: "p", targetId: "e",
  channelId: "c", model: "m", locale: "zh",
} as const;
const episode = { novelText: "甲：你回来了。", clips: [], voiceLines: [], storyboard: null };
const workflow = { id: "run", status: "queued" };

describe("direct storyboard submission", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.episode.mockResolvedValue(episode);
    mocks.create.mockResolvedValue({ workflow, reused: false });
  });

  it("organizes a saved script and builds its scenes in order in one owned workflow", async () => {
    await startEpisodeProductionWorkflow({ ...input, options: { reviewStoryboard: true } });
    expect(mocks.episode.mock.calls[0][0].where).toEqual({ id: "e", projectId: "p", project: { userId: "u" } });
    expect(mocks.create).toHaveBeenCalledOnce();
    expect(mocks.create.mock.calls[0][0]).toMatchObject({
      workflowType: "script-to-storyboard",
      input: { reviewStoryboard: true },
      steps: [
        { type: "organize_production_script" },
        { type: "build_scene_storyboard", dependsOn: ["organize_production_script"], input: { reviewStoryboard: true } },
      ],
    });
    expect(mocks.enqueue).toHaveBeenCalledOnce();
  });

  it("skips organizing structured scripts and leaves review off by default", async () => {
    const screenplay = JSON.stringify({ clipId: "c", originalText: episode.novelText, scenes: [{
      sceneNumber: 1, heading: { intExt: "INT", location: "家", time: "夜" }, characters: ["甲"],
      description: "玄关", content: [{ type: "dialogue", character: "甲", lines: "你回来了。" }],
    }] });
    mocks.episode.mockResolvedValue({ ...episode, clips: [{ screenplay }] });
    mocks.create.mockResolvedValue({ workflow, reused: true });
    await startEpisodeProductionWorkflow(input);
    expect(mocks.create.mock.calls[0][0].steps).toMatchObject([
      { type: "build_scene_storyboard", input: { reviewStoryboard: false } },
    ]);
    expect(mocks.enqueue).not.toHaveBeenCalled();
  });

  it("keeps voice design available after review findings", async () => {
    mocks.episode.mockResolvedValue({ ...episode, voiceLines: [{ id: "line" }],
      storyboard: { status: "director_review_required", panels: [{ id: "shot" }] } });
    await startEpisodeProductionWorkflow({ ...input, operation: "start_voice_design" });
    expect(mocks.create.mock.calls[0][0].steps).toMatchObject([{ type: "design_voice_performance" }]);
  });
});
