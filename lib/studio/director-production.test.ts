import { beforeEach, describe, expect, it, vi } from "vitest";
import type { StoryboardPanelRecord } from "@/lib/novel/domain-types";
import type { BillingModelSnapshot } from "@/lib/model-catalog/contract";
import { DEFAULT_RUNTIME_SETTINGS } from "@/lib/settings/runtime-contract";
import { DEFAULT_SOUND_POLICY, DEFAULT_WORKFLOW_POLICY } from "@/lib/production-configuration/contract";
import { chooseProductionTier, requestedGoal, type ProductionChoice } from "./director-production-contract";
import { loadDirectorProduction, reviewProductionSteps, type ProductionScope } from "./director-production-plan";
import { quoteProductionRequests } from "./director-production-prices";
import { prepareDirectorStep } from "./director-production";

const stores = vi.hoisted(() => ({
  episode: vi.fn(), board: vi.fn(), activities: vi.fn(), tasks: vi.fn(), channels: vi.fn(), mediaAssets: vi.fn(),
  bindings: vi.fn(), settings: vi.fn(), preflight: vi.fn(), image: vi.fn(), video: vi.fn(), workflow: vi.fn(),
}));
vi.mock("@/lib/server/prisma", () => ({ prisma: {
  episode: { findFirst: stores.episode }, channel: { findMany: stores.channels },
  workflowRun: { findFirst: stores.activities }, mediaTask: { findMany: stores.tasks },
  assetReference: { findMany: async () => [] },
  mediaAsset: { findMany: stores.mediaAssets },
} }));
vi.mock("@/lib/settings/runtime-store", () => ({ loadProjectMediaDefaults: async () => DEFAULT_RUNTIME_SETTINGS }));
vi.mock("@/lib/production-configuration/store", () => ({ resolveProductionConfiguration: stores.settings, ConfigurationError: class extends Error {} }));
vi.mock("@/lib/model-catalog/resolver", () => ({ captureBillingSnapshotSet: stores.bindings }));
vi.mock("@/lib/novel/domain-store", () => ({ getStoryboard: stores.board, listNovelCharacters: async () => [], listNovelLocations: async () => [] }));
vi.mock("@/lib/production/domain-store", () => ({ listProductionProps: async () => [] }));
vi.mock("@/lib/billing/media-budget", () => ({ getMediaBudgetSummary: async () => ({ remaining: "60" }) }));
vi.mock("@/lib/billing/service", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/billing/service")>(), getUserBalance: async () => ({ available: "100" }),
}));
vi.mock("@/lib/media/storyboard-batch-preflight", () => ({ preflightStoryboardBatch: stores.preflight }));
vi.mock("@/lib/media/project-asset-tasks", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/media/project-asset-tasks")>(),
  createStoryboardPanelImageTask: stores.image, createStoryboardPanelVideoTask: stores.video,
}));
vi.mock("./agent-production-actions", () => ({ startEpisodeProductionWorkflow: stores.workflow }));

const scope: ProductionScope = { userId: "owner", projectId: "project", episodeId: "ep3", locale: "zh", goal: "image" };
const panel = (id: string, selected = false) => ({
  id, panelIndex: Number(id), characters: [], props: [], durationSeconds: 7, videoSegments: [],
  imageAssetId: selected ? "selected" : null, description: "渡船停下", updatedAt: "v1",
}) as unknown as StoryboardPanelRecord;
const price = (specKey: string, amount: string, capability = "image"): BillingModelSnapshot => ({
  bindingId: "binding", upstreamModel: "custom", channelId: "channel", mode: "legacy", provider: "custom",
  schemaVersion: 1, capability, specKey, rates: [{ unit: capability === "text" ? "request" : capability, unitPrice: amount }],
});
const model = (id: string, amount: string | null, resolution: string, preferred = false): ProductionChoice => ({
  id, amount, resolution, preferred, channelId: id, channel: "自用", model: id, requests: 1, structured: false, seconds: 0, free: amount === "0",
});
const preflight = (amount = "0.2") => ({
  quota: { estimatedCredits: amount }, blockers: [], requestCount: 1,
  items: [{ issues: [], preview: { configurationHash: "configuration", requestHash: "request" } }],
});
beforeEach(() => {
  vi.clearAllMocks();
  stores.episode.mockResolvedValue({ novelText: "第一场 渡船", project: { config: {} }, clips: [], updatedAt: "v1" });
  stores.board.mockResolvedValue({ status: "ready", version: 1, panels: [panel("0", true), panel("1")] });
  stores.activities.mockResolvedValue(null);
  stores.tasks.mockResolvedValue([]);
  stores.mediaAssets.mockResolvedValue([]);
  stores.channels.mockResolvedValue([{ id: "channel", name: "自用", protocol: "openai-compatible",
    models: [{ id: "binding", modelId: "custom", capabilitiesJson: "{}" }] }]);
  stores.bindings.mockResolvedValue({ models: [price("default", "0.2")] });
  stores.settings.mockResolvedValue({ sound: DEFAULT_SOUND_POLICY, workflow: DEFAULT_WORKFLOW_POLICY, agents: {}, sources: [] });
  stores.preflight.mockResolvedValue(preflight());
  stores.workflow.mockResolvedValue({ reused: false });
});

describe("director plan", () => {
  it("allows an empty shot after the first reference is selected but blocks an outdated board", async () => {
    const panels = [{ ...panel("0"), status: "stale" }];
    stores.board.mockResolvedValueOnce({ status: "ready", version: 1, panels });
    const { plan } = await loadDirectorProduction(scope);
    expect(plan).toMatchObject({ next: "image", targets: ["0"] });
    expect(plan.reviewOnly).toBeUndefined();
    expect(stores.mediaAssets).not.toHaveBeenCalled();
    stores.board.mockResolvedValueOnce({ status: "stale", version: 1, panels });
    const blocked = (await loadDirectorProduction(scope)).plan;
    expect(blocked).toMatchObject({ reviewOnly: "stale", choices: [] });
    expect(blocked.steps.find(step => step.stage === "board")?.done).toBe(false);
  });
  it("requires review even at the goal when a chosen image is outdated and accepts its fresh replacement", async () => {
    stores.board.mockResolvedValue({ status: "ready", version: 1, panels: [{ ...panel("0", true), status: "stale" }] });
    stores.mediaAssets.mockResolvedValueOnce([{ id: "selected", metadataJson: '{"productionConfigurationStale":{"reason":"referenced_asset_changed"}}' }]);
    const { plan } = await loadDirectorProduction(scope);
    expect(stores.mediaAssets).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: { in: ["selected"] }, task: { userId: "owner", projectId: "project" } },
    }));
    expect(plan).toMatchObject({ reviewOnly: "stale", choices: [] });
    expect(plan.steps.at(-1)).toMatchObject({ stage: "image", done: false, reviewId: "0" });
    stores.board.mockResolvedValue({ status: "ready", version: 1, panels: [{ ...panel("0"), imageAssetId: "new", status: "stale" }] });
    stores.mediaAssets.mockResolvedValue([{ id: "new", metadataJson: "{}" }]);
    const fresh = (await loadDirectorProduction(scope)).plan;
    expect(fresh.reviewOnly).toBeUndefined();
    expect(fresh.steps.every(step => step.done)).toBe(true);
    expect((await loadDirectorProduction({ ...scope, goal: "video" })).plan.next).toBe("video");
  });
  it("only checks selected video segments when video is part of the goal", async () => {
    stores.board.mockResolvedValue({ status: "ready", version: 1, panels: [{ ...panel("0", true), status: "stale",
      videoSegments: [{ videoAssetId: "segment" }] }] });
    stores.mediaAssets.mockResolvedValue([{ id: "selected", metadataJson: null },
      { id: "segment", metadataJson: '{"productionConfigurationStale":{"fields":["asset.prop"]}}' }]);
    expect((await loadDirectorProduction(scope)).plan.reviewOnly).toBeUndefined();
    const { plan } = await loadDirectorProduction({ ...scope, goal: "video" });
    expect(plan.reviewOnly).toBe("stale");
    expect(plan.steps.at(-1)).toMatchObject({ stage: "video", done: false, reviewId: "0" });
  });
  it("stops at the requested stage and separates empty, pending and selected shots", () => {
    expect(requestedGoal("帮我把第 3 集制作到分镜图片完成，视频先不要生成")).toBe("image");
    expect(requestedGoal("只做到分镜设计，视频先别做")).toBe("board");
    expect(requestedGoal("做第 3 集到参考图")).toBe("assets");
    expect(requestedGoal("安排制作，不要用生图和视频生成")).toBe("board");
    expect(requestedGoal("只做到分场，不需要出图")).toBe("script");
    expect(requestedGoal("Plan the episode, text only")).toBe("board");
    const result = reviewProductionSteps({ source: true, structured: true, goal: "image", assets: [],
      panels: [panel("0", true), panel("1"), panel("2")],
      tasks: [{ id: "candidate", targetId: "1", progress: 100, status: "succeeded", kind: "image", batchId: null, assets: [{ id: "img" }] }] });
    expect(result.steps.at(-1)).toMatchObject({ stage: "image", count: 1, pending: 1, reviewId: "1" });
    expect(result.shots.map(p => p.id)).toEqual(["2"]);
    expect(result.next).toBe("image");
  });
  it("reuses a selected reference and skips another asset awaiting adoption", () => {
    const target = { targetType: "character" as const, targetId: "a", name: "贺平", candidateIds: [], prompt: "甲", selected: true, candidate: true };
    const result = reviewProductionSteps({ source: true, structured: true, goal: "video", tasks: [], panels: [panel("0")],
      assets: [target, { ...target, targetId: "b", selected: false }, { ...target, targetId: "c", selected: false, candidate: false }] });
    expect(result.batch.map(item => item.targetId)).toEqual(["c"]);
    expect(result.next).toBe("assets");
    expect(result.steps.find(step => step.stage === "assets")).toMatchObject({ pending: 1, count: 1, total: 3 });
  });
  it("honors missing prices, free models, preferred channel and actual output resolution", () => {
    const choices = [model("unknown", null, "4k"), model("best", "1", "1080p"), model("own", "0", "480p"), model("default", "0.2", "720p", true)];
    expect(chooseProductionTier(choices, "economy")?.id).toBe("own");
    expect(chooseProductionTier(choices, "quality")?.id).toBe("best");
    expect(chooseProductionTier(choices, "balanced")?.id).toBe("default");
    expect(chooseProductionTier(choices.slice(0, 1), "quality")).toBeUndefined();
    const rates = [price("default", "0.2"), price("resolution=2k", "0")];
    expect(quoteProductionRequests(rates, [{ count: 2, resolution: "1k" }], false)).toEqual({ amount: "0.4", free: false });
    expect(quoteProductionRequests(rates, [{ count: 2, resolution: "2k" }], false)).toEqual({ amount: "0", free: true });
    expect(quoteProductionRequests([], [{ count: 1 }], false).amount).toBeNull();
  });
  it("keeps the project channel when the same model has two group prices", async () => {
    stores.episode.mockResolvedValueOnce({ novelText: "第一场 渡船", project: { config: { storyboardModel: "studio::custom" } }, clips: [], updatedAt: "v1" });
    stores.channels.mockResolvedValueOnce(["default", "studio"].map(id => ({
      id, name: id, protocol: "openai-compatible", models: [{ id: id + "-binding", modelId: "custom", capabilitiesJson: "{}" }],
    })));
    stores.bindings.mockResolvedValueOnce({ models: [
      { ...price("default", "0.1"), bindingId: "default-binding", channelId: "default" },
      { ...price("default", "0.2"), bindingId: "studio-binding", channelId: "studio",
        channelGroup: { id: "pro", name: "制作", multiplier: "2" } },
    ] });
    const { plan } = await loadDirectorProduction(scope);
    expect(chooseProductionTier(plan.choices, "balanced")).toMatchObject({
      channelId: "studio", model: "custom", channelGroup: { multiplier: "2" }, preferred: true,
    });
    expect(chooseProductionTier(plan.choices, "economy")).toMatchObject({ channelId: "default", preferred: false });
  });
  it("checks ownership and published context before loading channel prices", async () => {
    stores.episode.mockResolvedValueOnce(null);
    await expect(loadDirectorProduction(scope)).rejects.toMatchObject({ status: 404 });
    expect(stores.episode).toHaveBeenCalledWith(expect.objectContaining({ where: {
      id: "ep3", projectId: "project", project: { userId: "owner" },
    } }));
    stores.settings.mockResolvedValueOnce({ agents: { studio_workflow_agent: { contextScopes: ["current_episode"] } } });
    await expect(loadDirectorProduction(scope)).rejects.toMatchObject({ status: 403 });
    expect(stores.bindings).not.toHaveBeenCalled();
  });
  it("checks the approved preview and submits only the unmade shot at the chosen channel", async () => {
    const { plan } = await loadDirectorProduction(scope);
    expect(plan.targets).toEqual(["1"]);
    const action = { revision: plan.revision, choiceId: plan.choices[0].id };
    const step = await prepareDirectorStep(scope, action);
    await expect(step.submit()).rejects.toMatchObject({ status: 409 });
    expect(stores.image).not.toHaveBeenCalled();
    const approved = await prepareDirectorStep(scope, { ...action, approval: step.preview.approval });
    await expect(approved.submit()).resolves.toMatchObject({ submitted: 1, failures: [] });
    expect(stores.image).toHaveBeenCalledWith(expect.objectContaining({ userId: "owner", episodeId: "ep3",
      panelId: "1", channelId: "channel", model: "custom", resolution: "1k",
      previewConfigurationHash: "configuration", previewRequestHash: "request", idempotencyKey: expect.any(String) }));
    expect(stores.video).not.toHaveBeenCalled();
  });
  it("rejects changed prices and an already active shot without creating another task", async () => {
    const { plan } = await loadDirectorProduction(scope);
    const action = { revision: plan.revision, choiceId: plan.choices[0].id };
    const { preview } = await prepareDirectorStep(scope, action);
    stores.preflight.mockResolvedValueOnce(preflight("0.5"));
    const stale = await prepareDirectorStep(scope, { ...action, approval: preview.approval });
    await expect(stale.submit()).rejects.toMatchObject({ status: 409 });
    stores.tasks.mockResolvedValue([{ id: "run", status: "running", targetId: "1", kind: "image", progress: 40, assets: [] }]);
    await expect(prepareDirectorStep(scope, action)).rejects.toMatchObject({ status: 409 });
    expect(stores.image).not.toHaveBeenCalled();
  });
  it("starts only the next missing workflow and never the combined automatic workflow", async () => {
    stores.board.mockResolvedValue(null);
    stores.bindings.mockResolvedValue({ models: [price("default", "0", "text")] });
    const { plan } = await loadDirectorProduction(scope);
    expect(plan.next).toBe("script");
    const action = { revision: plan.revision, choiceId: plan.choices[0].id };
    const { preview } = await prepareDirectorStep(scope, action);
    const step = await prepareDirectorStep(scope, { ...action, approval: preview.approval });
    await step.submit();
    expect(stores.workflow).toHaveBeenCalledWith(expect.objectContaining({
      operation: "start_script_organization", channelId: "channel", targetId: "ep3", model: "custom",
    }));
    expect(stores.image).not.toHaveBeenCalled();
    expect(stores.video).not.toHaveBeenCalled();
  });
  it("leaves potentially billable failures for recovery and an unrelated workflow for its own controls", async () => {
    stores.tasks.mockResolvedValue([{ id: "failed", targetId: "1", status: "failed", kind: "image", assets: [],
      providerExecution: { submissionStartedAt: new Date() } }]);
    expect((await loadDirectorProduction(scope)).plan).toMatchObject({ reviewOnly: "recovery", choices: [], failedCount: 1 });
    stores.activities.mockResolvedValue({ id: "other", status: "running", workflowType: "voice-analysis", steps: [] });
    expect((await loadDirectorProduction(scope)).plan.activity).toMatchObject({ canPause: false, canCancel: false });
    expect(stores.image).not.toHaveBeenCalled();
  });
  it("presents real workflow progress and allows resuming paused in-scope work", async () => {
    stores.activities.mockResolvedValue({ id: "paused", status: "paused", workflowType: "script-to-storyboard",
      steps: [{ status: "succeeded" }, { status: "paused" }] });
    const { plan } = await loadDirectorProduction(scope);
    expect(plan.activity).toMatchObject({ canPause: true, canCancel: true, status: "paused", progress: 50 });
    expect(plan.choices).toHaveLength(0);
  });
});
