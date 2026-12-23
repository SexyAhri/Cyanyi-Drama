import { beforeEach, describe, expect, it, vi } from "vitest";
import { AssetImageSkipped } from "@/lib/media/missing-asset-image";
import { ProjectAssetTaskError } from "@/lib/media/project-asset-tasks";
import { POST } from "./route";

const create = vi.hoisted(() => vi.fn());
vi.mock("@/lib/server/auth", () => ({
  ensureAnonymousUser: async () => ({ user: { id: "owner" } }),
  attachSessionCookie: (response: Response) => response,
}));
vi.mock("@/lib/settings/runtime-store", () => ({
  loadUserRuntimeSettings: async () => ({ imageGenerationCount: 4, imageGenerationResolution: "2k" }),
}));
vi.mock("@/lib/media/project-asset-tasks", () => ({
  createProjectImageTask: create, ProjectAssetTaskError: class extends Error {},
}));

const one = { targetType: "prop", targetId: "lamp", prompt: "蓝色车厢顶灯" };
const two = { targetType: "location", targetId: "bus" };
const three = { targetType: "character", targetId: "driver" };
const accepted = { task: { id: "image-job" }, entity: { id: "lamp", entityType: "prop" } };
const post = (items: unknown[], extra: object = { missingOnly: true }) => POST(
  new Request("http://localhost/api/projects/project/assets/generate-batch", {
    method: "POST", body: JSON.stringify({ channelId: "channel", model: "image-model", prompt: "base", items, ...extra }),
  }),
  { params: Promise.resolve({ projectId: "project" }) },
);

describe("asset image batch", () => {
  beforeEach(() => { create.mockReset().mockResolvedValue(accepted); });

  it("submits one image per distinct missing entity with server-owned scope and count", async () => {
    const duplicate = { ...one, targetId: " lamp ", projectId: "attacker", userId: "other", imageGenerationCount: 9 };
    const result = await post([one, duplicate, two]);
    expect(result.status).toBe(202);
    expect(create).toHaveBeenCalledTimes(2);
    expect(create).toHaveBeenNthCalledWith(1, expect.objectContaining({
      ...one, userId: "owner", projectId: "project", missingOnly: true, useSelectedReference: false,
      mediaDefaults: { imageGenerationCount: 1, imageGenerationResolution: "2k" },
    }));
    expect(create).toHaveBeenNthCalledWith(2, expect.objectContaining({ ...two, prompt: "base" }));
    expect(await result.json()).toMatchObject({ count: 2, skipped: [], summary: { submitted: 2, failedToSubmit: 0 } });
  });

  it("reports skipped, failed and submitted targets separately", async () => {
    create.mockRejectedValueOnce(new AssetImageSkipped("active")).mockRejectedValueOnce(new ProjectAssetTaskError("目标资产不存在", 404));
    const result = await post([three, two, one]);
    expect(result.status).toBe(202);
    expect(await result.json()).toMatchObject({
      count: 1, results: [{ item: one, ...accepted }],
      skipped: [{ item: three, reason: "active" }],
      failures: [{ item: two, message: "目标资产不存在" }],
      summary: { requested: 3, submitted: 1, failedToSubmit: 1, skipped: 1 },
    });
  });

  it("accepts an entirely skipped batch without claiming any submission", async () => {
    create.mockRejectedValueOnce(new AssetImageSkipped("existing")).mockRejectedValueOnce(new AssetImageSkipped("active"));
    const result = await post([one, two]);
    expect(result.status).toBe(200);
    expect(await result.json()).toMatchObject({
      count: 0, results: [], failures: [],
      skipped: [{ item: one, reason: "existing" }, { item: two, reason: "active" }],
      summary: { requested: 2, submitted: 0, failedToSubmit: 0, skipped: 2 },
    });
  });

  it("does not silently truncate oversized fill requests or expose internal errors", async () => {
    const oversized = Array.from({ length: 51 }, (_, index) => ({ ...one, targetId: String(index) }));
    expect((await post(oversized)).status).toBe(400);
    expect(create).not.toHaveBeenCalled();
    create.mockRejectedValueOnce(new Error("database error with internal details"));
    const result = await post([one]);
    expect(result.status).toBe(400);
    expect(await result.json()).toMatchObject({
      count: 0, message: "资产图片任务提交失败，请稍后重试",
      failures: [{ item: one, message: "资产图片任务提交失败，请稍后重试" }],
    });
  });

  it("rejects ambiguous fill requests and preserves ordinary batch defaults", async () => {
    expect((await post([one], { missingOnly: "true" })).status).toBe(400);
    expect(create).not.toHaveBeenCalled();
    const result = await post([one], {});
    expect(create).toHaveBeenCalledWith(expect.objectContaining({
      useSelectedReference: true, mediaDefaults: { imageGenerationCount: 4, imageGenerationResolution: "2k" },
    }));
    expect(create.mock.calls[0][0]).not.toHaveProperty("missingOnly");
    expect(await result.json()).not.toHaveProperty("skipped");
  });
});
