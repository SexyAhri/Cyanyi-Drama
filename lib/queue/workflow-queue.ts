import { randomUUID } from "node:crypto";

import { Queue } from "bullmq";
import { getRedisConnection } from "./connection";
import { prisma } from "@/lib/server/prisma";

export const WORKFLOW_QUEUE_NAME = "cyanyi-workflow";
export const CATALOG_WORKFLOW_QUEUE_NAME = "cyanyi-workflow-catalog-v1";
export type WorkflowJob = {
  runId: string;
  userId: string;
  projectId: string;
  maxAttempts?: number;
};
const queues = new Map<string, Queue<WorkflowJob>>();
export function getWorkflowQueue(snapshotVersion?: 1) {
  const name = snapshotVersion === 1 ? CATALOG_WORKFLOW_QUEUE_NAME : WORKFLOW_QUEUE_NAME;
  let queue = queues.get(name);
  if (!queue) { queue = new Queue<WorkflowJob>(name, { connection: getRedisConnection() }); queues.set(name, queue); }
  return queue;
}
export async function enqueueWorkflowJob(job: WorkflowJob) {
  try {
    const run = await prisma.workflowRun.findFirst({ where: { id: job.runId, userId: job.userId }, select: { input: true } });
    if (!run) throw new Error("WORKFLOW_NOT_FOUND");
    const version = (run.input as { billingSnapshots?: unknown } | null)?.billingSnapshots !== undefined ? 1 : undefined;
    const queued = await getWorkflowQueue(version).add("workflow", job, {
      jobId: `${job.runId}_${randomUUID()}`,
      attempts: Math.max(1, job.maxAttempts ?? 1),
      backoff: { type: "exponential", delay: 1000 },
      removeOnComplete: 1000,
      removeOnFail: 1000,
    });
    const now = new Date();
    await prisma.workflowRun.updateMany({
      where: { id: job.runId, userId: job.userId, status: "queued" },
      data: { heartbeatAt: now, updatedAt: now },
    });
    return queued;
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Queue unavailable.";
    const now = new Date();
    const updated = await prisma.workflowRun.updateMany({
      where: {
        id: job.runId,
        userId: job.userId,
        status: { in: ["queued", "running"] },
      },
      data: {
        status: "failed",
        error: { code: "QUEUE_ENQUEUE_FAILED", message },
        completedAt: now,
        activeDedupeKey: null,
        leaseOwner: null,
        leaseExpiresAt: null,
        updatedAt: now,
      },
    });
    if (updated.count) {
      await prisma.workflowEvent.create({
        data: {
          runId: job.runId,
          type: "failed",
          status: "failed",
          message,
          payload: { code: "QUEUE_ENQUEUE_FAILED" },
        },
      });
    }
    throw error;
  }
}
