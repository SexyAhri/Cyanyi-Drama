import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  owns: vi.fn(), readEditor: vi.fn(), writeEditor: vi.fn(), storyboard: vi.fn(),
  lines: vi.fn(), tracks: vi.fn(), create: vi.fn(), enqueue: vi.fn(),
}));
vi.mock("@/lib/server/prisma", () => ({ prisma: {
  episode: { count: db.owns }, storyboard: { findFirst: db.storyboard },
  editorProject: { findFirst: db.readEditor, updateMany: db.writeEditor },
  voiceLine: { findMany: db.lines }, episodeAudioTrack: { findMany: db.tracks },
} }));
vi.mock("@/lib/server/auth", () => ({
  ensureAnonymousUser: async () => ({ user: { id: "u" } }),
  attachSessionCookie: (response: Response) => response,
}));
vi.mock("@/lib/media/task-store", () => ({ createDatabaseMediaTaskStore: () => ({ create: db.create }) }));
vi.mock("@/lib/media/task-submit", () => ({ enqueuePersistedMediaTask: db.enqueue }));
import { POST } from "./route";

const clip = { id: "panel", assetId: "adopted" };
function render(quickClips: unknown) {
  return POST(new Request("http://localhost/test", { method: "POST", body: JSON.stringify({
    quickClips, ratio: "9:16", resolution: "720p", timelineRenderSnapshot: { userId: "forged" },
  }) }), { params: Promise.resolve({ projectId: "p", episodeId: "e" }) });
}

beforeEach(() => {
  vi.clearAllMocks();
  db.owns.mockResolvedValue(1);
  db.storyboard.mockResolvedValue({ panels: [
    { id: "panel", panelIndex: 0, videoAssetId: "adopted", videoAsset: { storageKey: "video.mp4" }, durationSeconds: 4, videoSegments: [] },
    { id: "skipped", panelIndex: 1, videoAssetId: "other", durationSeconds: 3, videoSegments: [] },
  ] });
  db.lines.mockResolvedValue([{ id: "line", matchedPanelId: "panel" }, { id: "omit", matchedPanelId: "skipped" }]);
  db.tracks.mockResolvedValue([]);
  db.enqueue.mockImplementation(async (_user, task) => task);
});

describe("quick MP4 export", () => {
  it("queues a server-owned local snapshot without reading or writing any editor data", async () => {
    const result = await render([clip]);
    expect(result.status).toBe(202);
    expect(db.readEditor).not.toHaveBeenCalled();
    expect(db.writeEditor).not.toHaveBeenCalled();
    expect(db.create).toHaveBeenCalledOnce();
    const task = db.create.mock.calls[0][0];
    expect(task).toMatchObject({ targetType: "editor_render", targetId: "quick:e", provider: "local", model: "local-ffmpeg",
      request: { operation: "render_timeline", width: 720, height: 1280, timelineRenderSnapshot: {
        userId: "u", projectId: "p", episodeId: "e", voiceLines: [{ id: "line" }],
        storyboard: { panels: [{ id: "panel", videoAsset: { storageKey: "video.mp4" } }] },
      } } });
    expect(JSON.parse(task.request.timelineRenderSnapshot.editorProject.timelineJson)).toMatchObject({
      duration: 4, tracks: [{ id: "panel", videoAssetId: "adopted", type: "video" }],
    });
    expect(db.enqueue).toHaveBeenCalledWith("u", task);
    expect((await result.json()).task.request).toEqual({});
  });
  it("rejects invalid lists, stale choices, and inaccessible episodes before queueing", async () => {
    expect((await render([])).status).toBe(400);
    expect((await render([{ ...clip, assetId: "other" }])).status).toBe(409);
    db.owns.mockResolvedValueOnce(0);
    expect((await render([clip])).status).toBe(404);
    expect(db.create).not.toHaveBeenCalled();
    expect(db.writeEditor).not.toHaveBeenCalled();
  });
});
