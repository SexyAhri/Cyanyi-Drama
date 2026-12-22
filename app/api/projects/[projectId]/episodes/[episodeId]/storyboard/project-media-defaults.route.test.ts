import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_RUNTIME_SETTINGS } from "@/lib/settings/runtime-contract";
import { POST as preview } from "./[panelId]/prompt-preview/route";
import { POST as submitVideo } from "./[panelId]/generate-video/route";
import { POST as submitImage } from "./[panelId]/generate/route";
import { POST as preflight } from "./batch-preflight/route";
import { POST as submitVideoBatch } from "./generate-video-batch/route";
import { POST as submitImageBatch } from "./generate-batch/route";

const mocks = vi.hoisted(() => ({
  projectConfig: vi.fn(),
  settings: vi.fn(),
  createTask: vi.fn(),
}));
vi.mock("@/lib/server/auth", () => ({
  ensureAnonymousUser: async () => ({ user: { id: "owner" }, sessionId: "session" }),
  attachSessionCookie: (response: Response) => response,
}));
vi.mock("@/lib/server/prisma", () => ({
  prisma: {
    userRuntimeSettings: { findUnique: mocks.settings },
    projectConfig: {
      findFirst: mocks.projectConfig,
      findUnique: async () => ({ artStyle: "chinese-ink" }),
    },
    project: { count: async () => 1 },
    episode: { count: async () => 1 },
    productionConfiguration: { findMany: async () => [] },
    channel: { findFirst: async () => ({
      id: "channel", protocol: "autodl-comfyui", providerKey: "autodl",
      models: [{ capabilitiesJson: "{}" }],
    }) },
    providerModel: { count: async () => 1, findFirst: async () => ({ capabilitiesJson: "{}" }) },
    mediaTask: { count: async () => 0, findMany: async () => [] },
    storyboardPanel: {
      count: async () => 1,
      findFirst: async () => ({
        id: "panel", durationSeconds: 5, imagePrompt: "沈砚倚在炉边。", videoPrompt: "沈砚捡起铁铲。",
        charactersJson: "[]", propsJson: "[]", locationName: null,
        storyboard: { status: "ready", episode: { novelText: "炉边", description: "清晨" } },
        imageAsset: { id: "frame", url: "data:image/png;base64,AQID", mimeType: "image/png" },
      }),
    },
  },
}));
vi.mock("@/lib/assets/story-world", () => ({
  loadProjectAssetStoryWorldContext: async () => ({ lock: { setting: "premodern" }, groundingText: "古镇" }),
  getStoryWorldDirective: () => "古镇",
}));
vi.mock("@/lib/model-catalog/resolver", () => ({ billingRates: async () => [] }));
vi.mock("@/lib/billing/media-budget", () => ({ getMediaBudgetSummary: async () => ({ configured: false }) }));
vi.mock("@/lib/media/task-store", () => ({ createDatabaseMediaTaskStore: () => ({ create: mocks.createTask }) }));
vi.mock("@/lib/media/task-submit", () => ({ enqueuePersistedMediaTask: async (_user: string, task: unknown) => task }));

const context = { params: Promise.resolve({ projectId: "project", episodeId: "episode", panelId: "panel" }) };
const video = { kind: "video", channelId: "channel", model: "minimax_h3_lightx2v_v5" };
function request(body: object) {
  return new Request("http://localhost/storyboard", { method: "POST", body: JSON.stringify(body) });
}

describe("project output settings across storyboard routes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.settings.mockResolvedValue(DEFAULT_RUNTIME_SETTINGS);
    mocks.projectConfig.mockResolvedValue({ videoRatio: "9:16", videoResolution: "720p" });
  });

  it.each([
    { input: video, ratio: "9:16", resolution: "768p竖", single: submitVideo, batch: submitVideoBatch },
    { input: { ...video, ratio: "16:9", resolution: "1080p" }, ratio: "16:9", resolution: "1080p横", single: submitVideo, batch: submitVideoBatch },
    { input: { kind: "image", channelId: "channel", model: "image-model" }, ratio: "9:16", resolution: "1k", single: submitImage, batch: submitImageBatch },
  ])("keeps $input.kind output and preview hash for $ratio at $resolution", async ({ input, ratio, resolution, single, batch }) => {
    const reviewed = (await (await preview(request(input), context)).json()).preview;
    expect(reviewed.parameters).toMatchObject({ ratio, resolution });
    expect(reviewed.requestHash).toMatch(/^[0-9a-f]{64}$/);
    const item = { panelId: "panel", previewRequestHash: reviewed.requestHash, previewConfigurationHash: reviewed.configurationHash };
    const batchBody = { ...input, items: [item] };
    const checked = (await (await preflight(request(batchBody), context)).json()).preflight;
    expect(checked.blockers).toEqual([]);
    expect(checked.items[0].preview.requestHash).toBe(reviewed.requestHash);
    expect((await single(request({ ...input, ...item }), context)).status).toBe(202);
    expect((await batch(request(batchBody), context)).status).toBe(202);
    expect(mocks.createTask).toHaveBeenCalledTimes(2);
    for (const [task] of mocks.createTask.mock.calls)
      expect(task.request).toMatchObject({ ratio, resolution });
    expect(mocks.projectConfig).toHaveBeenCalledWith(expect.objectContaining({
      where: { projectId: "project", project: { userId: "owner" } },
    }));
  });

  it("falls back to user defaults per missing or unsupported project field", async () => {
    mocks.settings.mockResolvedValue({ ...DEFAULT_RUNTIME_SETTINGS, videoGenerationRatio: "1:1", videoGenerationResolution: "1080p" });
    mocks.projectConfig.mockResolvedValueOnce(null).mockResolvedValueOnce({ videoRatio: "9:16", videoResolution: "" });
    const inherited = (await (await preview(request(video), context)).json()).preview;
    expect(inherited.parameters).toMatchObject({ ratio: "1:1", resolution: "1080p(1:1)" });
    const partial = (await (await preview(request(video), context)).json()).preview;
    expect(partial.parameters).toMatchObject({ ratio: "9:16", resolution: "1080p竖" });
  });

  it("rejects an outdated preview before either single or batch persistence", async () => {
    const reviewed = (await (await preview(request(video), context)).json()).preview;
    mocks.projectConfig.mockResolvedValue({ videoRatio: "16:9", videoResolution: "720p" });
    const item = { panelId: "panel", previewRequestHash: reviewed.requestHash };
    expect((await submitVideo(request({ ...video, ...item }), context)).status).toBe(409);
    expect((await submitVideoBatch(request({ ...video, items: [item] }), context)).status).toBe(409);
    expect(mocks.createTask).not.toHaveBeenCalled();
  });
});
