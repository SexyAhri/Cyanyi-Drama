import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  projectCount: vi.fn(),
  episodeCount: vi.fn(),
  findFirst: vi.fn(),
  create: vi.fn(),
  resolveConfiguration: vi.fn(),
  assertPreview: vi.fn(),
  captureContext: vi.fn(),
  captureProject: vi.fn(),
}));

vi.mock("@/lib/server/prisma", () => ({ prisma: {
  project: { count: mocks.projectCount },
  episode: { count: mocks.episodeCount },
  workflowRun: { findFirst: mocks.findFirst, create: mocks.create },
} }));
vi.mock("@/lib/production-configuration/store", () => ({ resolveProductionConfiguration: mocks.resolveConfiguration }));
vi.mock("@/lib/settings/runtime-store", () => ({ loadUserRuntimeSettings: vi.fn(async () => DEFAULT_RUNTIME_SETTINGS) }));
vi.mock("@/lib/production-configuration/execution", () => ({ assertPreviewConfiguration: mocks.assertPreview }));
vi.mock("@/lib/model-catalog/resolver", () => ({ captureBillingSnapshotSet: vi.fn(async () => ({ schemaVersion: 1, models: [] })) }));
vi.mock("@/lib/media/storyboard-prompt-design", () => ({ captureStoryboardPromptContext: mocks.captureContext }));
vi.mock("@/lib/production/story-package-generation", () => ({ captureStoryPackageProject: mocks.captureProject }));

import { configurationSnapshotSchema, DEFAULT_SOUND_POLICY, DEFAULT_WORKFLOW_POLICY } from "@/lib/production-configuration/contract";
import { DEFAULT_RUNTIME_SETTINGS } from "@/lib/settings/runtime-contract";
import { loadUserRuntimeSettings } from "@/lib/settings/runtime-store";
import { createOrReuseWorkflowRun } from "./store";

const configuration = () => ({
  format: "production-configuration-v1" as const,
  sound: DEFAULT_SOUND_POLICY,
  agents: {},
  workflow: { ...DEFAULT_WORKFLOW_POLICY, templates: {} },
  sources: [],
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.projectCount.mockResolvedValue(1);
  mocks.episodeCount.mockResolvedValue(1);
  mocks.findFirst.mockResolvedValue(null);
  mocks.resolveConfiguration.mockResolvedValue(configuration());
  mocks.assertPreview.mockImplementation(() => undefined);
  mocks.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => {
    const now = new Date("2026-10-14T00:00:00.000Z");
    const stepRows = (data.steps as { create: Record<string, unknown>[] }).create;
    return {
      ...data,
      output: null,
      error: null,
      workflowVersion: 1,
      queuedAt: now,
      startedAt: null,
      heartbeatAt: null,
      leaseExpiresAt: null,
      cancelRequestedAt: null,
      completedAt: null,
      createdAt: now,
      updatedAt: now,
      steps: stepRows.map((step, index) => ({
        ...step,
        id: `step-${index}`,
        status: "pending",
        attempt: 0,
        output: null,
        error: null,
        startedAt: null,
        completedAt: null,
      })),
      events: [{ id: "event-1", stepId: null, type: "created", status: "queued", message: null, payload: {}, createdAt: now }],
      checkpoints: [],
      stepAttempts: [],
    };
  });
});

describe("workflow execution after configuration management removal", () => {
  it.each(["storyboard_panel_prompt_video_reference", "storyboard_panel_prompt_video_first-last", "storyboard_panel_video_review"])(
    "captures the selected shot and account runtime settings for %s", async targetType => {
      const runtime = { ...DEFAULT_RUNTIME_SETTINGS, workflowConcurrency: 7, structuredRequestTimeoutSeconds: 31, structuredOutputStreaming: false, screenplayClipMaxChars: 800 };
      vi.mocked(loadUserRuntimeSettings).mockResolvedValueOnce(runtime);
      mocks.resolveConfiguration.mockImplementationOnce(async (_, scope) => ({
        ...configuration(), sound: { ...DEFAULT_SOUND_POLICY, mode: scope.panelId === "shot" ? "silent" : "native" },
      }));
      mocks.captureContext.mockResolvedValue({ panel: { id: "shot" } });
      await createOrReuseWorkflowRun({
        id: "run-shot", userId: "user-1", projectId: "project-1", episodeId: "episode-1",
        workflowType: "storyboard-prompt-design", targetType, targetId: "shot",
        input: { panelId: "shot", productionConfiguration: configuration() },
        steps: [{ key: "design", type: "design_storyboard_media_prompt" }],
      });
      expect(loadUserRuntimeSettings).toHaveBeenCalledWith("user-1");
      expect(mocks.resolveConfiguration).toHaveBeenCalledWith("user-1", { projectId: "project-1", episodeId: "episode-1", panelId: "shot" });
      const snapshot = configurationSnapshotSchema.parse(mocks.create.mock.calls[0][0].data.input.productionConfiguration);
      expect(snapshot.sound.mode).toBe("silent");
      expect(snapshot.workflow.concurrency).toBe(DEFAULT_WORKFLOW_POLICY.concurrency);
      expect(snapshot.workflow).toMatchObject({ requestTimeoutSeconds: 31, structuredOutputStreaming: false, screenplayClipMaxChars: 800 });
      expect(snapshot.workflow).not.toHaveProperty("videoGenerationRatio");
    },
  );
  it.each([1, 2, 4, 8])("freezes the account's %i story asset batches and ignores caller overrides", async concurrency => {
    vi.mocked(loadUserRuntimeSettings).mockResolvedValueOnce({ ...DEFAULT_RUNTIME_SETTINGS, workflowConcurrency: concurrency });
    mocks.captureProject.mockResolvedValue({ id: "project-1" });
    await createOrReuseWorkflowRun({
      id: "run-story", userId: "user-1", projectId: "project-1", workflowType: "story-package-generation",
      input: { concurrency: 3 },
      steps: [{ key: "generate_story_package", type: "generate_story_package", input: { concurrency: 7 } }],
    });
    expect(mocks.create.mock.calls[0][0].data.input).toMatchObject({
      concurrency, productionConfiguration: { workflow: { concurrency } },
    });
  });
  it("replaces forged story-package project snapshots with a server-owned frozen capture", async () => {
    const snapshot = { id: "project-1", name: "原项目", config: { artStyle: "anime", episodeTargetDurationSeconds: 90 } };
    mocks.captureProject.mockResolvedValue(snapshot);
    await createOrReuseWorkflowRun({ id: "run-story", userId: "user-1", projectId: "project-1", workflowType: "story-package-generation",
      input: { projectSnapshot: { id: "foreign" } },
      steps: [{ key: "generate_story_package", type: "generate_story_package", input: { projectSnapshot: { config: { artStyle: "forged" } } } }],
    });
    expect(mocks.captureProject).toHaveBeenCalledWith("user-1", "project-1");
    expect(mocks.create.mock.calls[0][0].data.steps.create[0].input.projectSnapshot).toEqual(snapshot);
  });
  it("replaces forged caller snapshots with a server capture in persisted step input", async () => {
    mocks.captureContext.mockResolvedValue({ panel: { id: "panel", imageAssetId: "owned-image" } });
    await createOrReuseWorkflowRun({ id: "run-snapshot", userId: "user-1", projectId: "project-1", episodeId: "episode-1", workflowType: "storyboard-prompt-design",
      input: { panelId: "panel", capturedContext: { panel: { imageAssetId: "foreign" } } },
      steps: [{ key: "design", type: "design_storyboard_media_prompt", input: { capturedContext: { fake: true } } }],
    });
    expect(mocks.captureContext).toHaveBeenCalledWith({ userId: "user-1", projectId: "project-1", episodeId: "episode-1", panelId: "panel" });
    expect(mocks.resolveConfiguration).toHaveBeenCalledWith("user-1", { projectId: "project-1", episodeId: "episode-1", panelId: "panel" });
    expect(mocks.create.mock.calls[0][0].data.steps.create[0].input.capturedContext).toEqual({ panel: { id: "panel", imageAssetId: "owned-image" } });
  });
  it("freezes video design specs server-side and validates generic steps", async () => {
    const videoOptions = { style: "timeline", operation: "refine", selection: { start: 0, end: 2 },
      target: { channelId: "c", model: "v", durationSeconds: 8 } };
    const definition = { id: "test", userId: "user-1", projectId: "project-1", episodeId: "episode-1",
      workflowType: "storyboard-prompt-design", input: { panelId: "shot", kind: "video", currentPrompt: "转身", videoOptions },
      steps: [{ key: "design", type: "design_storyboard_media_prompt" }] };
    const capturedContext = { panel: { id: "shot" }, videoTarget: { model: "v", durations: [8] } };
    mocks.captureContext.mockResolvedValue(capturedContext);
    await createOrReuseWorkflowRun(definition);
    expect(mocks.captureContext).toHaveBeenCalledWith(expect.objectContaining({ videoOptions }));
    expect(mocks.create.mock.calls[0][0].data.steps.create[0].input.capturedContext).toEqual(capturedContext);
    await expect(createOrReuseWorkflowRun({
      ...definition, input: { ...definition.input, currentPrompt: "转" },
    })).rejects.toMatchObject({ status: 400 });
    expect(mocks.create).toHaveBeenCalledOnce();
  });
  it("rejects a step that would use the sound policy for another shot", async () => {
    await expect(createOrReuseWorkflowRun({
      id: "run-mismatch", userId: "user-1", projectId: "project-1", episodeId: "episode-1",
      workflowType: "storyboard-prompt-design", targetType: "storyboard_panel_prompt_video_reference",
      targetId: "first", input: { panelId: "first" },
      steps: [{ key: "design", type: "design_storyboard_media_prompt", input: { panelId: "other" } }],
    })).rejects.toThrow("WORKFLOW_PANEL_SCOPE_MISMATCH");
    expect(mocks.create).not.toHaveBeenCalled();
  });
  it("uses the supplied execution graph and saves the immutable execution snapshot", async () => {
    const result = await createOrReuseWorkflowRun({
      id: "run-1",
      userId: "user-1",
      projectId: "project-1",
      episodeId: "episode-1",
      workflowType: "episode-preproduction",
      steps: [
        { key: "build_scene_storyboard", type: "build_scene_storyboard" },
        { key: "analyze_episode_voice", type: "analyze_episode_voice" },
      ],
    });

    expect(result?.workflow.steps).toMatchObject([
      { key: "build_scene_storyboard", dependsOn: [], retryable: true, maxAttempts: 3 },
      { key: "analyze_episode_voice", dependsOn: [], retryable: true, maxAttempts: 3 },
    ]);
    expect(result?.workflow.workflowVersion).toBe(1);
    expect(result?.workflow.input?.orchestrationSnapshot).toMatchObject({
      templateType: "episode-preproduction",
      templateVersion: 1,
      steps: [
        { key: "build_scene_storyboard", requiredArtifactTypes: ["production-script.scenes"] },
        { key: "analyze_episode_voice", requiredArtifactTypes: ["storyboard.scenes"] },
      ],
    });
    expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        input: expect.objectContaining({
          concurrency: 2,
          productionConfiguration: expect.objectContaining({
            workflow: expect.objectContaining({ templates: configuration().workflow.templates }),
          }),
        }),
      }),
    }));
  });

  it("still rejects a missing prerequisite in the execution graph", async () => {
    await expect(createOrReuseWorkflowRun({
      id: "run-2",
      userId: "user-1",
      projectId: "project-1",
      episodeId: "episode-1",
      workflowType: "episode-preproduction",
      steps: [
        { key: "organize_production_script", type: "organize_production_script" },
        { key: "build_scene_storyboard", type: "build_scene_storyboard", dependsOn: ["missing"] },
      ],
    })).rejects.toThrow("WORKFLOW_DEPENDENCY_NOT_FOUND");
    expect(mocks.create).not.toHaveBeenCalled();
  });
});
