import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ create: vi.fn(), get: vi.fn(), enqueue: vi.fn() }));
vi.mock("@/lib/server/auth", () => ({ ensureAnonymousUser: vi.fn().mockResolvedValue({ user: { id: "owner" }, sessionId: null }), attachSessionCookie: (r: Response) => r }));
vi.mock("@/lib/settings/runtime-store", () => ({ loadUserRuntimeSettings: vi.fn().mockResolvedValue({ workflowStepMaxAttempts: 3 }) }));
vi.mock("@/lib/queue/workflow-queue", () => ({ enqueueWorkflowJob: mocks.enqueue }));
vi.mock("@/lib/workflow/store", () => ({ createOrReuseWorkflowRun: mocks.create, getWorkflowRun: mocks.get }));
import { POST } from "./route";
const context = { params: Promise.resolve({ projectId: "project", episodeId: "episode", panelId: "panel" }) };
const body = { channelId: "channel", model: "vision", kind: "video", action: "design" };
const call = (input: unknown) => POST(new Request("http://localhost/test", { method: "POST", body: JSON.stringify(input) }), context);
beforeEach(() => { vi.clearAllMocks(); mocks.create.mockResolvedValue({ workflow: { id: "run" }, reused: false }); mocks.get.mockResolvedValue({ status: "succeeded", output: { design: { prompt: "雨中停步", designNotes: [], continuitySafeguards: [] }, trace: {} } }); });
describe("prompt design API", () => {
  it("rejects client URLs, snapshots and unknown fields before creating a task", async () => {
    for (const field of ["capturedContext", "imageUrls", "videoAssetId"]) expect((await call({ ...body, [field]: "foreign" })).status).toBe(400);
    expect(mocks.create).not.toHaveBeenCalled();
  });
  const video = { ...body, action: "design", currentPrompt: "  雨🌧中停步  ", async: true };
  const videoOptions = { style: "auto", operation: "refine", selection: { start: 3, end: 6 },
    instruction: "动作更慢", target: { channelId: "camera", model: "film", resolution: "720p", durationSeconds: 7 } };
  it("sends the exact draft, selection and target constraints to the step", async () => {
    expect((await call({ ...video, videoOptions })).status).toBe(202);
    expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({
      input: expect.objectContaining({ currentPrompt: video.currentPrompt, videoOptions }),
      steps: [expect.objectContaining({ input: expect.objectContaining({ currentPrompt: video.currentPrompt, videoOptions }) })],
    }));
  });
  it.each([
    { style: "automatic" },
    { operation: "shorten" },
    { selection: undefined },
    { selection: { start: 0, end: 2 } },
    { selection: { start: 4, end: 6 } },
    { selection: { start: 3, end: 4 } },
    { selection: { start: 3, end: 18 } },
    { instruction: "长".repeat(601) },
    { target: { ...videoOptions.target, durationSeconds: 0 } },
    { target: { ...videoOptions.target, capabilities: {} } },
    { target: { ...videoOptions.target, baseUrl: "https://example.invalid" } },
  ])("rejects an invalid edit before enqueuing a model call", async invalid => {
    expect((await call({ ...video, videoOptions: { ...videoOptions, ...invalid } })).status).toBe(400);
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.enqueue).not.toHaveBeenCalled();
  });
  it("preserves keyframe edits and rejects a conflicting pending draft", async () => {
    const edit = { ...videoOptions, target: undefined, instruction: "保留雨景" };
    const request = { ...video, kind: "image", mode: "reference", locale: "zh", videoOptions: edit };
    expect((await call(request)).status).toBe(202);
    const submitted = mocks.create.mock.calls[0][0];
    expect(submitted.steps[0].input).toMatchObject(JSON.parse(JSON.stringify(request)));
    mocks.create.mockResolvedValue({ workflow: { id: "pending", input: submitted.input }, reused: true });
    expect((await call(request)).status).toBe(202);
    expect((await call({ ...request, currentPrompt: "  雪🌨中停步  " })).status).toBe(409);
    expect(mocks.enqueue).toHaveBeenCalledOnce();
  });
  it("forbids video settings on keyframe edits", async () => {
    expect((await call({ ...video, kind: "image", videoOptions })).status).toBe(400);
    const still = { ...video, kind: "image", videoOptions: { ...videoOptions, target: undefined } };
    expect((await call({ ...still, mode: "first-last" })).status).toBe(400);
    expect((await call({ ...still, videoOptions: { ...still.videoOptions, style: "timeline" } })).status).toBe(400);
    expect((await call({ ...still, videoOptions: { ...still.videoOptions, selection: { start: 4, end: 6 } } })).status).toBe(400);
    expect(mocks.create).not.toHaveBeenCalled();
  });
  it("reuses an identical task without replacing another draft with a stale result", async () => {
    const request = { ...video, mode: "reference", locale: "zh", videoOptions };
    mocks.create.mockResolvedValue({ workflow: { id: "pending", input: request }, reused: true });
    expect((await call(request)).status).toBe(202);
    expect((await call({ ...request, currentPrompt: "另一个镜头草稿文本" })).status).toBe(409);
    expect((await call({ ...request, videoOptions: { ...videoOptions, style: "timeline" } })).status).toBe(409);
    expect(mocks.enqueue).not.toHaveBeenCalled();
  });
  it("returns a candidate from an owner-scoped prompt design task", async () => {
    const response = await call(body);
    expect(response.status).toBe(200);
    expect(mocks.create.mock.calls[0][0]).toMatchObject({ userId: "owner", projectId: "project", episodeId: "episode", targetId: "panel",
      workflowType: "storyboard-prompt-design", steps: [{ type: "design_storyboard_media_prompt", retryable: true, maxAttempts: 3 }] });
    expect(await response.json()).toMatchObject({ design: { prompt: "雨中停步" }, workflowId: "run" });
    expect(mocks.enqueue).toHaveBeenCalledOnce();
  });
  it("rejects a new frame diagnosis before queueing anything", async () => {
    expect((await call({ ...body, action: "review-video" })).status).toBe(400);
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.enqueue).not.toHaveBeenCalled();
  });
  it("returns accepted task identity immediately for background polling", async () => {
    const response = await call({ ...body, async: true });
    expect(response.status).toBe(202);
    expect(await response.json()).toEqual({ pending: true, workflowId: "run" });
    expect(mocks.get).not.toHaveBeenCalled();
  });
  it("surfaces missing ownership and failure without a success result", async () => {
    mocks.create.mockResolvedValueOnce(null);
    expect((await call(body)).status).toBe(404);
    mocks.create.mockRejectedValueOnce(Object.assign(new Error("forbidden"), { status: 403 }));
    expect((await call(body)).status).toBe(403);
    mocks.get.mockResolvedValueOnce({ status: "failed", error: { message: "VISION_MODEL_REQUIRED" } });
    const response = await call(body);
    expect(response.status).toBe(502);
    expect(await response.json()).toMatchObject({ message: "VISION_MODEL_REQUIRED", workflowId: "run" });
  });
});
