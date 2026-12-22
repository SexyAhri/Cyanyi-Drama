import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET, POST } from "./route";

const mocks = vi.hoisted(() => ({
  scope: vi.fn(), config: vi.fn(), read: vi.fn(), execute: vi.fn(),
}));
vi.mock("@/lib/server/auth", () => ({
  ensureAnonymousUser: async () => ({ user: { id: "owner" }, sessionId: "session" }),
  attachSessionCookie: (response: Response) => response,
}));
vi.mock("@/lib/production-configuration/store", () => ({
  assertConfigurationScope: mocks.scope, resolveProductionConfiguration: mocks.config,
}));
vi.mock("@/lib/production/story-extension", () => ({ readExtension: mocks.read, executeExtension: mocks.execute }));

const context = { params: Promise.resolve({ projectId: "mine" }) };
const post = (data: unknown) => POST(new Request("http://localhost/", { method: "POST", body: JSON.stringify(data) }), context);
const undo = { action: "undo", baseId: "version" };

describe("director extension scope and policy", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.config.mockResolvedValue({ agents: {} });
    mocks.execute.mockResolvedValue({ state: null });
  });

  it("rejects another project before loading its settings or material", async () => {
    mocks.scope.mockRejectedValue(Object.assign(new Error("项目不存在"), { status: 404 }));
    expect((await post(undo)).status).toBe(404);
    expect(mocks.scope).toHaveBeenCalledWith("owner", { projectId: "mine" });
    expect(mocks.config).not.toHaveBeenCalled();
    expect(mocks.execute).not.toHaveBeenCalled();
  });

  it.each([
    { disabledOperations: ["start_story_package_generation"] },
    { contextScopes: ["project_materials", "current_episode"] },
    { contextScopes: ["project_materials", "character_assets"] },
    { contextScopes: ["current_episode", "character_assets"] },
  ])("enforces published permissions on previews and writes (%j)", async policy => {
    mocks.config.mockResolvedValue({ agents: { studio_workflow_agent: policy } });
    expect((await GET(new Request("http://localhost/"), context)).status).toBe(403);
    expect((await post(undo)).status).toBe(403);
    expect(mocks.read).not.toHaveBeenCalled();
    expect(mocks.execute).not.toHaveBeenCalled();
  });

  it("validates action shape and only uses the authenticated project and user", async () => {
    expect((await post({ action: "append", count: 1 })).status).toBe(400);
    expect((await post({ ...undo, userId: "other", projectId: "other" })).status).toBe(200);
    expect(mocks.execute).toHaveBeenCalledExactlyOnceWith({ userId: "owner", projectId: "mine" }, undo);
  });
});
