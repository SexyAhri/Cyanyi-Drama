import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildAssetGenerationPrompt } from "@/lib/assets/generation-prompt";
import { sanitizeMediaPrompt } from "@/lib/media/provider-prompt-safety";
import { DEFAULT_RUNTIME_SETTINGS } from "@/lib/settings/runtime-contract";
import type { CanvasDocument } from "@/lib/studio/canvas-document";
import { POST as generateAsset } from "../../../assets/generate/route";
import { POST as generate } from "./generate/route";
import { PUT as save } from "./route";

const mocks = vi.hoisted(() => ({
  canvas: vi.fn(), update: vi.fn(), character: vi.fn(), createAppearance: vi.fn(),
  panel: vi.fn(), createTask: vi.fn(), world: vi.fn(), enqueue: vi.fn(),
}));
vi.mock("@/lib/server/auth", () => ({
  ensureAnonymousUser: async () => ({ user: { id: "owner" }, sessionId: "session" }),
  attachSessionCookie: (response: Response) => response,
}));
vi.mock("@/lib/server/prisma", () => ({
  prisma: {
    userRuntimeSettings: { findUnique: async () => DEFAULT_RUNTIME_SETTINGS },
    projectConfig: {
      findFirst: async () => ({ videoRatio: "9:16", videoResolution: "720p" }),
      findUnique: async () => ({ artStyle: "american-comic" }),
    },
    project: { count: async () => 1 },
    episode: {
      count: async () => 1,
      findFirst: async () => ({ id: "episode", project: { config: { artStyle: "american-comic" } } }),
    },
    productionConfiguration: { findMany: async () => [] },
    creativeCanvas: { findUnique: mocks.canvas, upsert: vi.fn(), updateMany: mocks.update },
    novelCharacter: { findFirst: mocks.character },
    novelLocation: { findFirst: async () => ({ name: "药渣房", summary: "室内" }) },
    novelProp: { findFirst: async () => ({ name: "陶罐", summary: "红陶" }) },
    characterAppearance: { findFirst: async () => null, create: mocks.createAppearance },
    storyboardPanel: { findFirst: mocks.panel, count: async () => 1 },
    channel: { findFirst: async () => ({ id: "ch", protocol: "openai-compatible", providerKey: "provider" }) },
    providerModel: { count: async () => 1, findFirst: async () => ({ capabilitiesJson: "{}" }) },
    mediaTask: { count: async () => 0 },
  },
}));
vi.mock("@/lib/assets/story-world", () => ({ loadProjectAssetStoryWorldContext: mocks.world }));
vi.mock("@/lib/assets/project-store", () => ({
  listOwnedProjectMediaAssets: async (_user: string, _project: string, ids: string[]) =>
    ids.map(id => ({ id, url: `https://storage.test/${id}`, mimeType: "image/png" })),
}));
vi.mock("@/lib/media/task-store", () => ({
  createDatabaseMediaTaskStore: () => ({ create: mocks.createTask, findByIdempotencyKey: async () => null }),
}));
vi.mock("@/lib/media/task-submit", () => ({ enqueuePersistedMediaTask: mocks.enqueue }));

const context = { params: Promise.resolve({ projectId: "project", episodeId: "episode" }) };
const model = { channelId: "ch", model: "image-model" };
const prompt = buildAssetGenerationPrompt({
  kind: "character", name: "沈砚", description: "灰衣少年", artStyle: "american-comic",
});
function request(body: object) {
  return new Request("http://localhost/test", { method: "POST", body: JSON.stringify(body) });
}
function canvas(input: object) {
  return generate(request({ ...model, nodeId: "image", kind: "image", revision: 4, idempotencyKey: "key", ...input }), context);
}

describe("canvas asset sheet generation", () => {
  let document: CanvasDocument;
  beforeEach(() => {
    vi.resetAllMocks();
    document = {
      nodes: [
        { id: "character-shen", kind: "character", entityId: "shen", title: "沈砚", text: "与程五娘争执", x: 0, y: 0 },
        {
          id: "image", kind: "image", episodeLayer: "asset_image", title: "沈砚 · 图片", text: prompt, x: 1, y: 0,
          panelId: "furnace", panelPromptBase: { image: "程五娘在炉前", video: "翻阅簿册" },
          assetPromptBase: { entityId: "character-shen", prompt },
        },
      ],
      edges: [{ id: "link", from: "character-shen", to: "image", purpose: "story_asset" }],
      viewport: { x: 0, y: 0, k: 1 },
    };
    mocks.canvas.mockResolvedValue({ revision: 4, document });
    mocks.update.mockResolvedValue({ count: 1 });
    mocks.character.mockResolvedValue({ id: "shen", name: "沈砚", introduction: "药渣房杂役" });
    mocks.createAppearance.mockResolvedValue({ id: "appearance" });
    mocks.world.mockResolvedValue({ lock: { setting: "premodern_cultivation" } });
    mocks.enqueue.mockImplementation(async (_user, task) => task);
  });

  it("saves legacy sheets without their stale shot binding and keeps user edits", async () => {
    document.nodes[1].text = "自定义衣纹";
    document.nodes[1].assetId = "pinned";
    document.nodes[1].promptVersions = [{ id: "version", prompt, kind: "image", createdAt: "2026-11-01" }];
    const response = await save(request({ revision: 4, document }), context);
    expect(response.status).toBe(200);
    const node = mocks.update.mock.calls[0][0].data.document.nodes[1];
    expect(node).not.toHaveProperty("panelId");
    expect(node).not.toHaveProperty("panelPromptBase");
    expect(node).toMatchObject({ text: "自定义衣纹", assetId: "pinned", promptVersions: document.nodes[1].promptVersions });
  });

  it("uses the asset editor request for both preview and submission, ignoring a stale shot ID", async () => {
    const preview = await (await canvas({ preview: true })).json();
    expect(preview.prompt).toBe(`${prompt}\n古代东方修炼世界`);
    expect(preview.prompt).toContain("三视图");
    expect(preview.prompt).not.toMatch(/程五娘|炉前|构图：/u);
    expect(preview.references).toEqual([]);
    expect(preview.parameters.ratio).toBe("1:1");
    expect(mocks.createTask).not.toHaveBeenCalled();
    expect(mocks.createAppearance).not.toHaveBeenCalled();
    const response = await canvas({ previewRequestHash: preview.requestHash, previewConfigurationHash: preview.configurationHash });
    expect(response.status).toBe(202);
    const { task } = await response.json();
    expect(task).toMatchObject({
      targetType: "canvas_node", targetId: "image",
      request: { prompt: preview.prompt, canvasAssetTargets: [{ entityType: "character", entityId: "shen" }] },
    });
    expect(mocks.panel).not.toHaveBeenCalled();
    expect(mocks.createAppearance).not.toHaveBeenCalled();
    const direct = await generateAsset(request({ ...model, targetType: "character", targetId: "shen", prompt }), context);
    expect(direct.status).toBe(202);
    expect(task.request).toMatchObject((await direct.json()).task.request);
  });

  it("keeps user edits, previews provider rewrites and freezes only explicit references", async () => {
    document.nodes[1].text = "手改红衣，嘴角流出鲜血";
    document.nodes.push({ id: "cloth", kind: "prop", entityId: "fabric", title: "布料", text: "材质", assetId: "ref", x: 2, y: 0 });
    document.edges.push({ id: "ref", from: "cloth", to: "image", purpose: "reference" });
    const preview = await (await canvas({ preview: true })).json();
    expect(preview.references).toEqual([{ assetId: "ref", role: "reference_image" }]);
    expect(preview.prompt).toContain("手改红衣");
    expect(preview.prompt).toContain("嘴角留有少量红色水迹");
    const { task } = await (await canvas({ previewRequestHash: preview.requestHash })).json();
    expect(task.request.referenceImages).toMatchObject(preview.references);
    expect(task.request.canvasAssetTargets).toEqual([{ entityType: "character", entityId: "shen" }]);
    expect(sanitizeMediaPrompt(task.request.prompt).prompt).toBe(preview.prompt);
    document.nodes[2].assetId = "changed";
    expect((await canvas({ previewRequestHash: preview.requestHash })).status).toBe(409);
    expect(mocks.enqueue).toHaveBeenCalledTimes(1);
  });

  it("checks project ownership and keeps ordinary panel images on the shot route", async () => {
    mocks.character.mockResolvedValue(null);
    expect((await canvas({ preview: true })).status).toBe(404);
    expect(mocks.character).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: "shen", projectId: "project", project: { userId: "owner" } },
    }));
    delete document.nodes[1].episodeLayer;
    mocks.panel.mockResolvedValue(null);
    const response = await canvas({ preview: true });
    expect(response.status).toBe(400);
    expect((await response.json()).message).toContain("关联镜头不存在");
    expect(mocks.enqueue).not.toHaveBeenCalled();
  });

  it.each([
    ["location", "药渣房", "无人空镜"],
    ["prop", "陶罐", "单件道具"],
  ] as const)("keeps the %s sheet independent of the shot", async (kind, name, framing) => {
    document.nodes[0] = { ...document.nodes[0], kind, entityId: kind, title: name };
    document.nodes[1].text = buildAssetGenerationPrompt({ kind, name, artStyle: "american-comic" });
    const preview = await (await canvas({ preview: true })).json();
    expect(preview.prompt).toContain(framing);
    expect(preview.prompt).not.toMatch(/三视图|程五娘|沈砚/u);
    expect(mocks.panel).not.toHaveBeenCalled();
  });

  it("keeps the project video ratio and pose when generating an actual shot image", async () => {
    delete document.nodes[1].episodeLayer;
    document.nodes[1].text = "药渣房清晨";
    mocks.panel.mockResolvedValue({
      id: "furnace", imagePrompt: "药渣房清晨", charactersJson: "[]", propsJson: "[]", locationName: null,
      startStateJson: JSON.stringify({ body: "程五娘站在炉前" }),
      storyboard: { status: "ready", episode: { novelText: "炉边", description: "清晨" } },
    });
    const { preview, message } = await (await canvas({ preview: true })).json();
    expect(message).toBeUndefined();
    expect(preview.parameters.ratio).toBe("9:16");
    expect(preview.finalPrompt).toContain("程五娘站在炉前");
    const { task } = await (await canvas({ previewRequestHash: preview.requestHash })).json();
    expect(task).toMatchObject({
      targetType: "storyboard_panel", targetId: "furnace",
      request: { prompt: preview.finalPrompt, ratio: "9:16" },
    });
  });
});
