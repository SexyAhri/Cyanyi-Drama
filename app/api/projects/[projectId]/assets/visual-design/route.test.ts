import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET, POST, PUT } from "./route";
import { POST as batch } from "../visual-design-batch/route";

const create = vi.hoisted(() => vi.fn());
const save = vi.hoisted(() => vi.fn());
const versions = vi.hoisted(() => vi.fn());
vi.mock("@/lib/assets/visual-design", () => ({
  saveProjectAssetVisualProfile: save,
  getVisualDesignVersions: versions,
}));
vi.mock("@/lib/assets/visual-design-workflow", () => ({ createAssetVisualDesignWorkflow: create }));
vi.mock("@/lib/assets/project-store", () => ({ ProjectAssetError: class extends Error {} }));
vi.mock("@/lib/server/auth", () => ({
  ensureAnonymousUser: async () => ({ user: { id: "user-1" }, sessionId: null }),
  attachSessionCookie: (response: Response) => response,
}));
vi.mock("@/lib/workflow/store", () => ({ getWorkflowRun: vi.fn() }));

const context = { params: Promise.resolve({ projectId: "project-1" }) };
const target = { targetId: "item-1", targetType: "prop" };
const model = { channelId: "c", model: "m" };
const scope = { userId: "user-1", projectId: "project-1" };
const url = "https://test.invalid/api/projects/project-1/assets/visual-design";
function request(data: object, method = "POST") {
  return new Request(url, { method, body: JSON.stringify(data) });
}

describe("visual design route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    create.mockResolvedValue({ workflow: { id: "w" }, reused: false, conflicting: false });
  });

  it("forces preview for single requests including blank assets", async () => {
    const response = await POST(request({
      ...target, ...model, candidate: false, completeMissing: true, expectedUpdatedAt: null, instruction: "  暖色  ",
    }), context);
    expect(response.status).toBe(202);
    expect(create).toHaveBeenCalledWith({
      ...target, ...model, ...scope, locale: "zh", candidate: true, expectedUpdatedAt: null, instruction: "暖色",
    });
  });

  it("rejects incorrect revision formats and conflicting active jobs", async () => {
    expect((await POST(request({ ...target, ...model, expectedUpdatedAt: 42 }), context)).status).toBe(400);
    expect((await POST(request({ ...target, ...model, instruction: "a".repeat(1201) }), context)).status).toBe(400);
    expect(create).not.toHaveBeenCalled();
    create.mockResolvedValueOnce({ workflow: { id: "w" }, reused: true, conflicting: true });
    expect((await POST(request({ ...target, ...model }), context)).status).toBe(409);
  });

  it("scopes history and saves the candidate id without allowing caller-supplied provenance", async () => {
    versions.mockResolvedValue({ history: [], candidates: [], updatedAt: null });
    const response = await GET(new Request(url + "?" + new URLSearchParams(target)), context);
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(versions).toHaveBeenCalledWith({ ...scope, ...target });
    const spec = { visualIdentity: "铜镜" };
    save.mockResolvedValue({ spec });
    expect((await PUT(request({
      ...target, expectedUpdatedAt: null, candidateWorkflowId: "w", spec,
      source: "model", userId: "foreign", model: "forged", promptTrace: { text: "foreign" },
    }, "PUT"), context)).status).toBe(200);
    expect(save).toHaveBeenCalledWith({
      ...target, ...scope, spec, expectedUpdatedAt: null, candidateWorkflowId: "w",
    });
  });

  it("limits automatic writes to batch fills and rejects caller overrides of the authenticated target", async () => {
    const item = { ...target, userId: "foreign", projectId: "foreign", model: "unselected", completeMissing: true };
    const response = await batch(request({ ...model, items: [item, item] }), context);
    expect(await response.json()).toMatchObject({ count: 1 });
    expect(create).toHaveBeenCalledOnce();
    expect(create).toHaveBeenCalledWith({
      ...target, ...scope, ...model, locale: "zh", candidate: true, completeMissing: false,
    });
    await batch(request({ ...model, items: [target], completeMissing: true }), context);
    expect(create).toHaveBeenLastCalledWith({
      ...target, ...scope, ...model, locale: "zh", candidate: false, completeMissing: true,
    });
    create.mockResolvedValueOnce({ conflicting: true });
    expect(await (await batch(request({ ...model, items: [target] }), context)).json()).toMatchObject({ count: 0 });
  });
});
