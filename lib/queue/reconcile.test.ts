import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ findMany: vi.fn(), updateMany: vi.fn(), event: vi.fn(), enqueue: vi.fn() }));
vi.mock("@/lib/server/prisma", () => ({ prisma: {
  mediaTask: { findMany: mocks.findMany, updateMany: mocks.updateMany },
  mediaTaskEvent: { create: mocks.event },
  workflowRun: { findMany: async () => [] },
} }));
vi.mock("@/lib/billing/service", () => ({ reconcilePendingMediaCharges: async () => ({}) }));
vi.mock("@/lib/billing/model-charge", () => ({ releaseExpiredModelRequestCharges: async () => ({}) }));
vi.mock("./media-queue", () => ({ enqueueMediaJob: mocks.enqueue }));
vi.mock("./workflow-queue", () => ({ enqueueWorkflowJob: vi.fn() }));
import { reconcileStaleWork } from "./reconcile";

const stale = (changes: Record<string, unknown> = {}) => ({
  id: "saved-task", userId: "user", progress: 40, kind: "image", protocol: "openai-compatible",
  providerTaskId: null, executionPhase: "saving", projectId: null, episodeId: null, channelId: "channel", batchId: null,
  cancelRequestedAt: null,
  payload: { request: { billingSnapshot: { version: 1 } }, providerOutput: [{ id: "asset", kind: "image", url: "https://cdn.test/a.png" }] },
  ...changes,
});
describe("stale media recovery", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.updateMany.mockResolvedValue({ count: 1 });
  });
  function tasks(task: ReturnType<typeof stale>) {
    mocks.findMany.mockResolvedValueOnce([]).mockResolvedValueOnce([task]);
  }
  it("requeues a persisted output without requiring an upstream task ID or resume adapter", async () => {
    tasks(stale({ protocol: "bailian-dashscope" }));
    expect(await reconcileStaleWork()).toMatchObject({ resumedMediaTasks: 1 });
    expect(mocks.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ status: "running", cancelRequestedAt: null }),
      data: expect.objectContaining({ executionPhase: "downloading", status: "queued" }),
    }));
    expect(mocks.enqueue).toHaveBeenCalledWith(expect.objectContaining({ taskId: "saved-task", billingSnapshotVersion: 1, maxAttempts: 1 }));
    expect(mocks.event).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ payload: expect.objectContaining({ recoveryMode: "save_output" }) }) }));
  });
  it("keeps legacy recovery jobs on the legacy queue", async () => {
    tasks(stale({ providerTaskId: "known", executionPhase: "waiting_quota", payload: { request: {} } }));
    expect(await reconcileStaleWork()).toMatchObject({ resumedMediaTasks: 1 });
    expect(mocks.enqueue.mock.calls[0][0].billingSnapshotVersion).toBeUndefined();
  });
  it("does not requeue work whose cancellation was requested", async () => {
    tasks(stale({ cancelRequestedAt: new Date() }));
    expect(await reconcileStaleWork()).toMatchObject({ resumedMediaTasks: 0 });
    expect(mocks.enqueue).not.toHaveBeenCalled();
  });
  it("does not enqueue when another watchdog already claimed the task", async () => {
    tasks(stale()); mocks.updateMany.mockResolvedValue({ count: 0 });
    await reconcileStaleWork();
    expect(mocks.enqueue).not.toHaveBeenCalled(); expect(mocks.event).not.toHaveBeenCalled();
  });
  it("leaves the checkpoint intact if the recovery queue is unavailable", async () => {
    tasks(stale()); mocks.enqueue.mockRejectedValue(new Error("local queue unavailable"));
    expect(await reconcileStaleWork()).toMatchObject({ resumedMediaTasks: 0 });
    expect(mocks.updateMany.mock.calls[1][0].data).toMatchObject({ status: "failed", error: { code: "MEDIA_TASK_RECOVERY_ENQUEUE_FAILED" } });
    for (const [input] of mocks.updateMany.mock.calls) expect(input.data).not.toHaveProperty("payload");
  });
});
