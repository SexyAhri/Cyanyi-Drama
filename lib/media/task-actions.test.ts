import { beforeEach, describe, expect, it, vi } from "vitest";
import { BillingError } from "@/lib/billing/service";

import type { MediaTask } from "./task-contract";

const mocks = vi.hoisted(() => ({
  appendEvent: vi.fn(),
  cancelMediaJob: vi.fn(),
  claimFailedTaskForRetry: vi.fn(),
  enqueueMediaJob: vi.fn(),
  get: vi.fn(),
  requestCancel: vi.fn(),
  removeTerminal: vi.fn(),
  reserveMediaTaskCharge: vi.fn(),
  settleMediaTaskCharge: vi.fn(),
  update: vi.fn(),
  recoveryBlocker: vi.fn(),
}));
vi.mock("./provider-execution", () => ({ mediaExecutionRetryBlocker: mocks.recoveryBlocker }));

vi.mock("@/lib/billing/service", () => ({
  BillingError: class BillingError extends Error { status = 402; },
  reserveMediaTaskCharge: mocks.reserveMediaTaskCharge,
  settleMediaTaskCharge: mocks.settleMediaTaskCharge,
}));
vi.mock("@/lib/queue/media-queue", () => ({
  cancelMediaJob: mocks.cancelMediaJob,
  enqueueMediaJob: mocks.enqueueMediaJob,
}));
vi.mock("./task-store", () => ({
  createDatabaseMediaTaskStore: () => ({
    appendEvent: mocks.appendEvent,
    claimFailedTaskForRetry: mocks.claimFailedTaskForRetry,
    get: mocks.get,
    requestCancel: mocks.requestCancel,
    removeTerminal: mocks.removeTerminal,
    update: mocks.update,
  }),
}));

import { controlMediaTask, deleteMediaTask } from "./task-actions";

describe("media task actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.reserveMediaTaskCharge.mockResolvedValue(null);
    mocks.recoveryBlocker.mockResolvedValue(null);
  });

  it("rejects uncertain submissions before claiming, reserving or queueing again", async () => {
    mocks.get.mockResolvedValue(task({ status: "failed" }));
    mocks.recoveryBlocker.mockResolvedValue({ code: "MEDIA_PROVIDER_SUBMISSION_UNKNOWN", message: "Check upstream before retry" });
    await expect(controlMediaTask({ action: "retry", taskId: "task-1", userId: "user-1" })).rejects.toMatchObject({ status: 409, message: "Check upstream before retry" });
    expect(mocks.claimFailedTaskForRetry).not.toHaveBeenCalled();
    expect(mocks.reserveMediaTaskCharge).not.toHaveBeenCalled();
    expect(mocks.enqueueMediaJob).not.toHaveBeenCalled();
  });

  it("rejects a task outside the expected project before changing state", async () => {
    mocks.get.mockResolvedValue(task({ projectId: "project-b" }));

    const result = controlMediaTask({
      action: "cancel",
      projectId: "project-a",
      taskId: "task-1",
      userId: "user-1",
    });

    await expect(result).rejects.toMatchObject({
      status: 404,
    });
    expect(mocks.requestCancel).not.toHaveBeenCalled();
    expect(mocks.cancelMediaJob).not.toHaveBeenCalled();
  });

  it("keeps queued-task cancellation and billing settlement semantics", async () => {
    const current = task();
    const canceled = task({ status: "canceled" });
    mocks.get.mockResolvedValue(current);
    mocks.requestCancel.mockResolvedValue(canceled);
    mocks.cancelMediaJob.mockResolvedValue(undefined);
    mocks.settleMediaTaskCharge.mockResolvedValue(undefined);

    await expect(
      controlMediaTask({
        action: "cancel",
        projectId: "project-a",
        taskId: current.id,
        userId: "user-1",
      }),
    ).resolves.toMatchObject({
      ...canceled,
      cancellationPolicy: {
        provider: "not_submitted",
        lateResult: "none",
        providerMayStillCharge: false,
      },
    });
    expect(mocks.requestCancel).toHaveBeenCalledWith(current.id);
    expect(mocks.cancelMediaJob).toHaveBeenCalledWith(current.id);
    expect(mocks.settleMediaTaskCharge).toHaveBeenCalledWith(
      "user-1",
      current.id,
      false,
    );
  });

  it("requeues a failed task without changing its identity", async () => {
    const failed = task({
      error: { message: "failed", retryable: true },
      status: "failed",
    });
    mocks.get.mockResolvedValue(failed);
    mocks.claimFailedTaskForRetry.mockResolvedValue(true);
    mocks.enqueueMediaJob.mockResolvedValue({ id: "job-2" });

    const retried = await controlMediaTask({
      action: "retry",
      projectId: "project-a",
      taskId: failed.id,
      userId: "user-1",
    });

    expect(retried).toMatchObject({
      id: failed.id,
      queueJobId: expect.stringMatching(/^task-1_retry_/),
      retryCount: 1,
      status: "queued",
    });
    expect(mocks.claimFailedTaskForRetry).toHaveBeenCalledWith(
      expect.objectContaining({ id: failed.id, status: "queued" }),
      failed.updatedAt,
    );
    expect(mocks.enqueueMediaJob).toHaveBeenCalledWith(
      expect.objectContaining({
        maxAttempts: 1,
        projectId: "project-a",
        taskId: failed.id,
        queueJobId: retried.queueJobId,
      }),
    );
    expect(mocks.reserveMediaTaskCharge).toHaveBeenCalledWith("user-1", expect.objectContaining({ retryCount: 1 }));
  });

  it("does not reserve a new model charge when retry reuses a saved provider output", async () => {
    const failed = { ...task({ status: "failed", retryCount: 1 }), hasSavedProviderOutput: true };
    mocks.get.mockResolvedValue(failed);
    mocks.claimFailedTaskForRetry.mockResolvedValue(true);
    mocks.enqueueMediaJob.mockResolvedValue({ id: "job-3" });
    await controlMediaTask({ action: "retry", taskId: failed.id, userId: "user-1" });
    expect(mocks.reserveMediaTaskCharge).not.toHaveBeenCalled();
  });

  it("does not queue a retry when reservation fails due to the media budget", async () => {
    const failed = task({ status: "failed" });
    mocks.get.mockResolvedValue(failed);
    mocks.claimFailedTaskForRetry.mockResolvedValue(true);
    mocks.reserveMediaTaskCharge.mockRejectedValue(new BillingError("BILLING_MEDIA_BUDGET_EXCEEDED", 402));
    mocks.update.mockImplementation(async (value) => value);
    await expect(controlMediaTask({ action: "retry", taskId: failed.id, userId: "user-1" }))
      .rejects.toMatchObject({ status: 402, message: "BILLING_MEDIA_BUDGET_EXCEEDED" });
    expect(mocks.enqueueMediaJob).not.toHaveBeenCalled();
    expect(mocks.update).toHaveBeenCalledWith(expect.objectContaining({
      status: "failed",
      error: expect.objectContaining({ code: "BILLING_MEDIA_BUDGET_EXCEEDED", retryable: false }),
    }));
  });

  it("uses the new queue job when canceling a retried task", async () => {
    const current = task({ queueJobId: "task-1_retry_new" });
    mocks.get.mockResolvedValue(current);
    mocks.requestCancel.mockResolvedValue(task({ status: "canceled" }));
    await controlMediaTask({ action: "cancel", taskId: current.id, userId: "user-1" });
    expect(mocks.cancelMediaJob).toHaveBeenCalledWith(current.queueJobId);
  });

  it("keeps retry actionable when queue submission fails", async () => {
    mocks.get.mockResolvedValue(task({ status: "failed" }));
    mocks.claimFailedTaskForRetry.mockResolvedValue(true);
    mocks.update.mockImplementation(async value => value);
    mocks.enqueueMediaJob.mockRejectedValueOnce(new Error("Redis unavailable"));
    await expect(controlMediaTask({ action: "retry", taskId: "task-1", userId: "user-1" }))
      .rejects.toThrow("Redis unavailable");
    expect(mocks.update).toHaveBeenLastCalledWith(expect.objectContaining({
      status: "failed", error: { code: "QUEUE_ENQUEUE_FAILED", message: "Redis unavailable", retryable: true },
    }));
  });

  it("only enqueues a retry after atomically claiming the still-failed task", async () => {
    mocks.get.mockResolvedValue(task({ status: "failed" }));
    mocks.claimFailedTaskForRetry.mockResolvedValue(false);

    await expect(controlMediaTask({ action: "retry", taskId: "task-1", userId: "user-1" }))
      .rejects.toMatchObject({ status: 409 });
    expect(mocks.enqueueMediaJob).not.toHaveBeenCalled();
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("allows another explicit retry after the stored retry count is exhausted", async () => {
    const failed = task({
      error: { message: "failed again", retryable: false },
      maxRetries: 0,
      retryCount: 7,
      status: "failed",
    });
    mocks.get.mockResolvedValue(failed);
    mocks.claimFailedTaskForRetry.mockResolvedValue(true);
    mocks.enqueueMediaJob.mockResolvedValue({ id: failed.id });

    await expect(
      controlMediaTask({
        action: "retry",
        projectId: "project-a",
        taskId: failed.id,
        userId: "user-1",
      }),
    ).resolves.toMatchObject({ retryCount: 8, status: "queued" });
  });

  it("deletes failed or canceled media tasks", async () => {
    const failed = task({ status: "failed" });
    mocks.get.mockResolvedValue(failed);
    mocks.removeTerminal.mockResolvedValue(true);

    await expect(
      deleteMediaTask({ taskId: failed.id, userId: "user-1" }),
    ).resolves.toBeUndefined();
    expect(mocks.removeTerminal).toHaveBeenCalledWith(failed.id);
  });

  it("keeps successful media tasks because they own output assets", async () => {
    mocks.get.mockResolvedValue(task({ status: "succeeded" }));

    await expect(
      deleteMediaTask({ taskId: "task-1", userId: "user-1" }),
    ).rejects.toMatchObject({ status: 409 });
    expect(mocks.removeTerminal).not.toHaveBeenCalled();
  });
});

function task(overrides: Partial<MediaTask> = {}): MediaTask {
  return {
    createdAt: "2026-08-27T00:00:00.000Z",
    id: "task-1",
    kind: "image",
    maxRetries: 2,
    model: "test-model",
    progress: 0,
    projectId: "project-a",
    protocol: "openai-compatible",
    provider: "test-provider",
    request: {},
    retryCount: 0,
    spanId: "span-1",
    status: "queued",
    traceId: "trace-1",
    updatedAt: "2026-08-27T00:00:00.000Z",
    ...overrides,
  };
}
