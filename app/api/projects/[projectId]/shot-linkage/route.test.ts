import { beforeEach, describe, expect, it, vi } from "vitest";
import { PROMPT_IDS } from "@/lib/prompts";
import { LinkageError } from "@/lib/studio/shot-linkage";
import { GET, POST } from "./route";

const mocks = vi.hoisted(() => ({ user: vi.fn(), preview: vi.fn(), apply: vi.fn(), config: vi.fn() }));
vi.mock("@/lib/production-configuration/store", () => ({ resolveProductionConfiguration: mocks.config }));
vi.mock("@/lib/server/auth", () => ({ getCurrentUser: mocks.user }));
vi.mock("@/lib/server/prisma", () => ({ prisma: {} }));
vi.mock("@/lib/novel/storyboard-history", () => ({ archiveStoryboard: vi.fn() }));
vi.mock("@/lib/studio/shot-linkage", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/studio/shot-linkage")>(),
  previewLinkage: mocks.preview,
  applyLinkage: mocks.apply,
}));

const context = { params: Promise.resolve({ projectId: "drama" }) };
const owner = { userId: "viewer", projectId: "drama" };
const url = "http://localhost/api/projects/drama/shot-linkage";
const target = { kind: "character", assetId: "person" };
const action = { target, mode: "sync", scope: "scene", revision: "a".repeat(64), anchor: "shot", ids: ["shot"] };
const scopes = ["current_episode", "project_materials", "character_assets"];
const config = (contextScopes = scopes, disabledOperations: string[] = []) => ({
  agents: { [PROMPT_IDS.STUDIO_WORKFLOW_AGENT]: { contextScopes, disabledOperations } },
});
const get = (query = "") => GET(new Request(url + query), context);
const post = (body: unknown) => POST(new Request(url, {
  method: "POST", body: typeof body === "string" ? body : JSON.stringify(body),
}), context);

beforeEach(() => {
  vi.clearAllMocks();
  mocks.user.mockResolvedValue({ id: owner.userId });
  mocks.config.mockResolvedValue(config());
  mocks.preview.mockResolvedValue({ rows: [], revision: action.revision });
  mocks.apply.mockResolvedValue({ episodes: 1, changed: 1 });
});

describe("shot linkage API", () => {
  it("requires an authenticated session for both preview and adoption", async () => {
    mocks.user.mockResolvedValue(null);
    expect((await get()).status).toBe(401);
    expect((await post(action)).status).toBe(401);
    expect(mocks.preview).not.toHaveBeenCalled();
    expect(mocks.apply).not.toHaveBeenCalled();
  });

  it("keeps previews private and scopes reads and writes to the session and route", async () => {
    const response = await get();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toContain("private, no-store");
    expect(await response.json()).toEqual({ rows: [], revision: action.revision });
    expect(mocks.preview).toHaveBeenCalledWith(owner, undefined);
    expect((await get("?kind=character&assetId=person")).status).toBe(200);
    expect(mocks.preview).toHaveBeenLastCalledWith(owner, target);
    expect(mocks.apply).not.toHaveBeenCalled();
    const result = await post(action);
    expect(result.status).toBe(200);
    expect(await result.json()).toEqual({ episodes: 1, changed: 1 });
    expect(mocks.apply).toHaveBeenCalledWith(owner, action);
  });

  it.each(scopes)("denies director reads and writes without %s access", async missing => {
    mocks.config.mockResolvedValue(config(scopes.filter(scope => scope !== missing)));
    expect((await get("?director=1")).status).toBe(403);
    expect((await post({ ...action, director: true })).status).toBe(403);
    expect(mocks.config).toHaveBeenCalledWith(owner.userId, owner);
    expect(mocks.preview).not.toHaveBeenCalled();
    expect(mocks.apply).not.toHaveBeenCalled();
  });

  it("applies the director write policy independently on every submission", async () => {
    const request = { ...action, director: true };
    mocks.config.mockResolvedValue(config(scopes, ["start_storyboard_generation"]));
    expect((await get("?director=1&kind=character&assetId=person")).status).toBe(200);
    expect(mocks.preview).toHaveBeenCalledWith(owner, target);
    expect((await post(request)).status).toBe(403);
    expect(mocks.apply).not.toHaveBeenCalled();
    mocks.config.mockResolvedValue(config());
    expect((await post(request)).status).toBe(200);
    expect(mocks.apply).toHaveBeenCalledWith(owner, request);
  });

  it("rejects incomplete or foreign preview filters", async () => {
    for (const query of ["?userId=foreign", "?kind=character", "?assetId=a", "?kind=voice&assetId=a",
      "?kind=prop&assetId=", "?kind=prop&assetId=a&projectId=other", "?director=invalid"])
      expect((await get(query)).status).toBe(400);
    expect(mocks.preview).not.toHaveBeenCalled();
  });

  it("rejects invalid JSON, forged ownership or edits and incomplete selections before any write", async () => {
    for (const body of [
      "{bad", null, {}, { ...action, userId: "foreign" }, { ...action, projectId: "another" },
      { ...action, mode: "delete" }, { ...action, scope: "project" }, { ...action, revision: "expired" },
      { ...action, anchor: "" }, { ...action, ids: [] }, { ...action, ids: [""] }, { ...action, director: "1" },
      { ...action, target: { ...target, cue: "伪造外观" } }, { ...action, imagePrompt: "替换原稿" },
    ]) expect((await post(body)).status).toBe(400);
    expect(mocks.apply).not.toHaveBeenCalled();
  });

  it("returns domain errors and serialization conflicts without exposing database details", async () => {
    mocks.preview.mockRejectedValueOnce(new LinkageError("项目不存在。", 404));
    expect((await get()).status).toBe(404);
    mocks.apply.mockRejectedValueOnce(new LinkageError("请刷新预览。"));
    const stale = await post(action);
    expect(stale.status).toBe(409);
    expect(await stale.json()).toEqual({ message: "请刷新预览。" });
    for (const code of ["P2034", "P2002", "P9999"]) {
      mocks.apply.mockRejectedValueOnce({ code, message: "private database details" });
      const response = await post(action);
      expect(response.status).toBe(code === "P9999" ? 500 : 409);
      expect(await response.text()).not.toContain("private database details");
    }
  });
});
