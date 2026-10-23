import { enqueueMediaJob } from "@/lib/queue/media-queue";
import {
  BillingError,
  reserveMediaTaskCharge,
  settleMediaTaskCharge,
} from "@/lib/billing/service";
import { createDatabaseMediaTaskStore } from "./task-store";
import type { MediaTask } from "./task-contract";

/** Persists the queue id and turns enqueue failures into an actionable task failure. */
export async function enqueuePersistedMediaTask(
  userId: string,
  task: MediaTask,
) {
  const store = createDatabaseMediaTaskStore(userId);
  let chargeReserved = false;
  try {
    await store.update({ ...task, executionPhase: "waiting_quota" });
    chargeReserved = !!(await reserveMediaTaskCharge(userId, task));
    const queued = { ...task, executionPhase: "queued" as const, queueJobId: task.id };
    await store.update(queued);
    await enqueueMediaJob({
      ...(task.request.billingSnapshot !== undefined ? { billingSnapshotVersion: 1 as const } : {}),
      taskId: task.id,
      userId,
      projectId: task.projectId,
      episodeId: task.episodeId,
      channelId: task.channelId,
      priorityClass: task.batchId ? "batch" : "interactive",
      kind: task.kind,
      maxAttempts: 1,
    });
    return queued;
  } catch (error) {
    if (chargeReserved)
      await settleMediaTaskCharge(userId, task.id, false).catch(() => null);
    const now = new Date().toISOString();
    const billingError = error instanceof BillingError;
    const failed: MediaTask = {
      ...task,
      status: "failed",
      executionPhase: "failed",
      error: {
        code: billingError
          ? error.message
          : "QUEUE_ENQUEUE_FAILED",
        message: error instanceof Error ? error.message : "Queue unavailable.",
        retryable: !billingError,
      },
      completedAt: now,
      updatedAt: now,
    };
    await store.update(failed);
    throw error;
  }
}
