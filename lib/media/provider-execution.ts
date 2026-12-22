import { createHmac } from "node:crypto";
import { z } from "zod";
import { prisma } from "@/lib/server/prisma";
import { getAppSecret } from "@/lib/server/app-secret";
import { boundProviderBaseUrl, ProviderEndpointError } from "@/lib/server/provider-policy";
import { decryptSecret, encryptSecret } from "@/lib/server/crypto";
import { accessibleChannelWhere } from "@/lib/server/channel-access";
import { parseOpenAiCompatibleMediaTemplate } from "@/lib/providers/openai-compatible-media-template";
import type { GenerateProviderMediaInput } from "@/lib/providers/media/types";
import type { MediaTask } from "./task-contract";

type ExecutionContext = Pick<GenerateProviderMediaInput, "protocol" | "providerKey" | "baseUrl" | "model" | "mediaTemplate"> & { channelId: string };
const contextSchema = z.object({ channelId: z.string().min(1), protocol: z.string().min(1), providerKey: z.string().min(1), baseUrl: z.string(), model: z.string().min(1), mediaTemplate: z.unknown().optional() }).strict();
const messages = {
  MEDIA_PROVIDER_SUBMISSION_UNKNOWN: "该任务已开始提交，但没有可恢复的上游任务号或产物。无法确认上游是否接受，请先核对上游记录；系统不会再次提交此任务。",
  MEDIA_RECOVERY_CREDENTIAL_REVOKED: "此任务原来使用的 Key 已从渠道移除，恢复已阻止。请管理员核对原账户并恢复原 Key；不会切换到其他 Key 查询。",
  MEDIA_RECOVERY_CREDENTIAL_UNKNOWN: "此旧任务没有保存原凭据引用，无法确认查询账户。请先核对上游任务，系统不会使用当前 Key 猜测恢复。",
  MEDIA_RECOVERY_CHANNEL_UNAVAILABLE: "原渠道已停用、删除或无权访问，无法继续上游任务。",
  MEDIA_RECOVERY_ENDPOINT_CHANGED: "原任务地址已变更或不再允许使用，请核对渠道后重新创建任务。",
} as const;
export type MediaExecutionBlocker = { code: keyof typeof messages; message: string };
export class MediaProviderExecutionError extends Error {
  constructor(readonly code: keyof typeof messages) { super(messages[code]); }
}
function fail(code: keyof typeof messages): never { throw new MediaProviderExecutionError(code); }

/** Opaque, channel-scoped reference. No raw Key is retained in task data or logs. */
export function mediaCredentialFingerprint(channelId: string, apiKey: string) {
  return createHmac("sha256", getAppSecret()).update(JSON.stringify(["media-credential-v1", channelId, apiKey])).digest("hex");
}
function channelKeys(encryptedApiKeys: string) {
  return [...new Set(z.array(z.string()).parse(JSON.parse(decryptSecret(encryptedApiKeys))).map(key => key.trim()).filter(Boolean))];
}
function readContext(value: string): ExecutionContext {
  const parsed = contextSchema.parse(JSON.parse(decryptSecret(value)));
  return { ...parsed, protocol: parsed.protocol as ExecutionContext["protocol"], ...(parsed.mediaTemplate === undefined ? {} : { mediaTemplate: parseOpenAiCompatibleMediaTemplate(parsed.mediaTemplate) }) } as ExecutionContext;
}

/** Created once before first submission. Concurrent workers reuse the winning immutable row. */
export async function prepareMediaProviderExecution(input: { userId: string; taskId: string; candidate: ExecutionContext }) {
  return prisma.$transaction(async tx => {
    const task = await tx.mediaTask.findFirst({ where: { id: input.taskId, userId: input.userId, status: "running", cancelRequestedAt: null } });
    if (!task || task.channelId !== input.candidate.channelId || task.model !== input.candidate.model) throw new Error("MEDIA_EXECUTION_TASK_MISMATCH");
    const channel = await tx.channel.findFirst({ where: accessibleChannelWhere(input.userId, task.channelId!) });
    if (!channel) fail("MEDIA_RECOVERY_CHANNEL_UNAVAILABLE");
    const keys = channelKeys(channel.encryptedApiKeys);
    let saved = await tx.mediaProviderExecution.findUnique({ where: { taskId: task.id } });
    if (!saved) {
      if (task.providerTaskId) fail("MEDIA_RECOVERY_CREDENTIAL_UNKNOWN");
      boundProviderBaseUrl(channel.baseUrl, input.candidate.baseUrl);
      if (!keys[0]) throw new Error("MEDIA_TASK_API_KEY_MISSING");
      // createMany/skipDuplicates is atomic even when two processes prepare together.
      await tx.mediaProviderExecution.createMany({ data: [{ taskId: task.id, version: 1,
        credentialFingerprint: mediaCredentialFingerprint(channel.id, keys[0]), encryptedContext: encryptSecret(JSON.stringify(contextSchema.parse(input.candidate))) }], skipDuplicates: true });
      saved = await tx.mediaProviderExecution.findUniqueOrThrow({ where: { taskId: task.id } });
    }
    if (saved.version !== 1) throw new Error("MEDIA_EXECUTION_VERSION_UNSUPPORTED");
    if (saved.submissionStartedAt && !task.providerTaskId) fail("MEDIA_PROVIDER_SUBMISSION_UNKNOWN");
    const context = readContext(saved.encryptedContext);
    if (context.channelId !== task.channelId || context.model !== task.model) throw new Error("MEDIA_EXECUTION_TASK_MISMATCH");
    boundProviderBaseUrl(channel.baseUrl, context.baseUrl);
    const apiKey = keys.find(key => mediaCredentialFingerprint(channel.id, key) === saved.credentialFingerprint);
    if (!apiKey) fail("MEDIA_RECOVERY_CREDENTIAL_REVOKED");
    return { ...context, apiKey };
  });
}

/** Durable latch before any potentially billable submission; never reset on transport failure. */
export async function claimMediaProviderSubmission(userId: string, taskId: string) {
  await prisma.$transaction(async tx => {
    const task = await tx.mediaTask.findFirst({ where: { id: taskId, userId, status: "running", cancelRequestedAt: null } });
    if (!task?.channelId) throw new Error("MEDIA_EXECUTION_TASK_MISMATCH");
    const saved = await tx.mediaProviderExecution.findUnique({ where: { taskId } });
    if (!saved) throw new Error("MEDIA_EXECUTION_NOT_PREPARED");
    const channel = await tx.channel.findFirst({ where: accessibleChannelWhere(userId, task.channelId) });
    if (!channel) fail("MEDIA_RECOVERY_CHANNEL_UNAVAILABLE");
    if (!channelKeys(channel.encryptedApiKeys).some(key => mediaCredentialFingerprint(channel.id, key) === saved.credentialFingerprint)) fail("MEDIA_RECOVERY_CREDENTIAL_REVOKED");
    boundProviderBaseUrl(channel.baseUrl, readContext(saved.encryptedContext).baseUrl);
    const result = await tx.mediaProviderExecution.updateMany({ where: {
      taskId, version: 1, submissionStartedAt: null,
      task: { userId, status: "running", cancelRequestedAt: null, providerTaskId: null },
    }, data: { submissionStartedAt: new Date() } });
    if (!result.count) fail("MEDIA_PROVIDER_SUBMISSION_UNKNOWN");
  });
}

/** Same server-owned decision for preview and mutation. Saved output needs no provider credential. */
export async function mediaExecutionRetryBlocker(task: MediaTask, userId: string): Promise<MediaExecutionBlocker | null> {
  if (task.hasSavedProviderOutput || ["merge_episode_audio", "render_timeline", "lip_sync"].includes(String(task.request.operation))) return null;
  const saved = await prisma.mediaProviderExecution.findFirst({ where: { taskId: task.id, task: { userId } } });
  const blocker = (code: keyof typeof messages) => ({ code, message: messages[code] });
  if (!saved) return task.providerTaskId ? blocker("MEDIA_RECOVERY_CREDENTIAL_UNKNOWN") : null;
  if (saved.submissionStartedAt && !task.providerTaskId) return blocker("MEDIA_PROVIDER_SUBMISSION_UNKNOWN");
  const channel = task.channelId ? await prisma.channel.findFirst({ where: accessibleChannelWhere(userId, task.channelId) }) : null;
  if (!channel) return blocker("MEDIA_RECOVERY_CHANNEL_UNAVAILABLE");
  try {
    boundProviderBaseUrl(channel.baseUrl, readContext(saved.encryptedContext).baseUrl);
  } catch (error) {
    if (error instanceof ProviderEndpointError) return blocker("MEDIA_RECOVERY_ENDPOINT_CHANGED");
    throw error;
  }
  return channelKeys(channel.encryptedApiKeys).some(key => mediaCredentialFingerprint(channel.id, key) === saved.credentialFingerprint)
    ? null : blocker("MEDIA_RECOVERY_CREDENTIAL_REVOKED");
}
