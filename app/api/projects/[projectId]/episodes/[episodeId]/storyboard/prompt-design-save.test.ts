import { describe, expect, it, vi } from "vitest";
const save = vi.hoisted(() => vi.fn());
vi.mock("@/lib/server/auth", () => ({ ensureAnonymousUser: vi.fn().mockResolvedValue({ user: { id: "owner" }, sessionId: null }), attachSessionCookie: (r: Response) => r }));
vi.mock("@/lib/novel/domain-store", () => ({ getStoryboard: vi.fn(), saveStoryboard: save }));
vi.mock("@/lib/novel/storyboard-progress", () => ({ loadStoryboardProgress: vi.fn() }));
vi.mock("@/lib/studio/production-http", () => ({ submitEpisodeProductionRequest: vi.fn() }));
import { PUT } from "./route";
describe("saved spatial audit validation", () => {
  it("rejects the entire save if an invalid audit would otherwise filter out and delete a panel", async () => {
    const response = await PUT(new Request("http://localhost/test", { method: "PUT", body: JSON.stringify({ panels: [{ id: "panel", panelIndex: 0, videoPromptDesign: { designNotes: [], continuitySafeguards: [], spatialAudit: { referenceAssetIds: ["image"] } } }] }) }), { params: Promise.resolve({ projectId: "p", episodeId: "e" }) });
    expect(response.status).toBe(400); expect(save).not.toHaveBeenCalled();
  });
});

describe("manual shot saves", () => {
  const persist = (expectedVersion: unknown) => PUT(new Request("http://localhost/test", {
    method: "PUT",
    body: JSON.stringify({
      expectedVersion,
      panels: [{ panelIndex: 0, description: "站台", videoPrompt: "缓慢推进", durationSeconds: 6 }],
    }),
  }), { params: Promise.resolve({ projectId: "p", episodeId: "e" }) });

  it("preserves the create-only request for the first shot", async () => {
    save.mockResolvedValueOnce({ version: 1 });
    expect((await persist(null)).status).toBe(200);
    expect(save).toHaveBeenLastCalledWith("owner", "p", "e", expect.objectContaining({
      expectedVersion: null, panels: [expect.objectContaining({ videoPrompt: "缓慢推进" })],
    }));
  });
  it("never turns malformed version fields into unguarded saves", async () => {
    save.mockClear();
    expect((await persist("1")).status).toBe(400);
    expect(save).not.toHaveBeenCalled();
  });
  it("reports concurrent creation and stale edits as conflicts", async () => {
    save.mockRejectedValueOnce(Object.assign(new Error("conflict"), { code: "P2002" }));
    expect((await persist(null)).status).toBe(409);
    save.mockRejectedValueOnce(new Error("分镜已在其他页面更新，请重新加载后再保存"));
    expect((await persist(2)).status).toBe(409);
  });
});
