import { beforeEach, describe, expect, it, vi } from "vitest";
import { decryptSecret, encryptSecret } from "@/lib/server/crypto";
import type { MediaTask } from "./task-contract";
const mocks = vi.hoisted(() => ({ task: vi.fn(), channel: vi.fn(), saved: vi.fn(), create: vi.fn(), update: vi.fn() }));
vi.mock("@/lib/server/prisma", () => {
  const prisma = { mediaTask: { findFirst: mocks.task }, channel: { findFirst: mocks.channel }, mediaProviderExecution: { findFirst: mocks.saved, findUnique: mocks.saved, findUniqueOrThrow: mocks.saved, createMany: mocks.create, updateMany: mocks.update } };
  return { prisma: { ...prisma, $transaction: async (fn: (client: unknown) => unknown) => fn(prisma) } };
});
import { claimMediaProviderSubmission, mediaCredentialFingerprint, mediaExecutionRetryBlocker, prepareMediaProviderExecution } from "./provider-execution";

const context = { channelId: "channel", protocol: "openai-compatible" as const, providerKey: "provider", baseUrl: "https://original.test", model: "alias" };
const task = { id: "task", channelId: "channel", model: "alias", providerTaskId: null, request: {} };
const row = (started = false) => ({ taskId: "task", version: 1, credentialFingerprint: mediaCredentialFingerprint("channel", "original-key"), encryptedContext: encryptSecret(JSON.stringify(context)), submissionStartedAt: started ? new Date() : null });
describe("durable media execution", () => {
  beforeEach(() => {
    vi.resetAllMocks(); mocks.task.mockResolvedValue(task);
    mocks.channel.mockResolvedValue({ id: "channel", baseUrl: context.baseUrl, encryptedApiKeys: encryptSecret(JSON.stringify(["new-key", "original-key"])) });
    mocks.saved.mockResolvedValue(row()); mocks.update.mockResolvedValue({ count: 1 });
  });
  it("keeps the original Key and endpoint after reordering keys and editing the candidate", async () => {
    expect(await prepareMediaProviderExecution({ userId: "user", taskId: "task", candidate: { ...context, baseUrl: "https://changed.test" } }))
      .toMatchObject({ apiKey: "original-key", baseUrl: "https://original.test" });
    expect(mocks.create).not.toHaveBeenCalled();
  });
  it("persists an opaque fingerprint and encrypted context, without copying the raw Key", async () => {
    mocks.saved.mockResolvedValueOnce(null).mockResolvedValueOnce(row());
    await prepareMediaProviderExecution({ userId: "user", taskId: "task", candidate: context });
    const input = mocks.create.mock.calls[0][0];
    expect(JSON.stringify(input)).not.toContain("new-key");
    expect(JSON.stringify(input)).not.toContain("https://original.test");
    expect(JSON.parse(decryptSecret(input.data[0].encryptedContext))).toEqual(context);
    expect(input.skipDuplicates).toBe(true);
  });
  it("does not select a replacement Key after the original Key is removed", async () => {
    mocks.channel.mockResolvedValue({ id: "channel", baseUrl: context.baseUrl, encryptedApiKeys: encryptSecret('["new-key"]') });
    await expect(prepareMediaProviderExecution({ userId: "user", taskId: "task", candidate: context })).rejects.toMatchObject({ code: "MEDIA_RECOVERY_CREDENTIAL_REVOKED" });
  });
  it("does not bypass channel authorization with a saved execution", async () => {
    mocks.channel.mockResolvedValue(null);
    await expect(prepareMediaProviderExecution({ userId: "user", taskId: "task", candidate: context })).rejects.toMatchObject({ code: "MEDIA_RECOVERY_CHANNEL_UNAVAILABLE" });
  });
  it("blocks a submission whose previous attempt has no ID or output", async () => {
    mocks.saved.mockResolvedValue(row(true));
    await expect(prepareMediaProviderExecution({ userId: "user", taskId: "task", candidate: context })).rejects.toMatchObject({ code: "MEDIA_PROVIDER_SUBMISSION_UNKNOWN" });
  });
  it("allows querying the existing ID after submission started", async () => {
    mocks.saved.mockResolvedValue(row(true)); mocks.task.mockResolvedValue({ ...task, providerTaskId: "existing" });
    expect(await prepareMediaProviderExecution({ userId: "user", taskId: "task", candidate: context })).toMatchObject({ apiKey: "original-key" });
  });
  it("does not guess the credential of a legacy async task", async () => {
    mocks.saved.mockResolvedValue(null); mocks.task.mockResolvedValue({ ...task, providerTaskId: "existing" });
    await expect(prepareMediaProviderExecution({ userId: "user", taskId: "task", candidate: context })).rejects.toMatchObject({ code: "MEDIA_RECOVERY_CREDENTIAL_UNKNOWN" });
    expect(mocks.create).not.toHaveBeenCalled();
  });
  it("checks task ownership before reading a credential", async () => {
    mocks.task.mockResolvedValue(null);
    await expect(prepareMediaProviderExecution({ userId: "other", taskId: "task", candidate: context })).rejects.toThrow("TASK_MISMATCH");
    expect(mocks.channel).not.toHaveBeenCalled();
  });
  it("blocks a changed channel endpoint for the initial submission, preview and resume", async () => {
    mocks.channel.mockResolvedValue({ id: "channel", baseUrl: "https://other.test",
      encryptedApiKeys: encryptSecret(JSON.stringify(["original-key"])) });
    mocks.saved.mockResolvedValueOnce(null);
    await expect(prepareMediaProviderExecution({ userId: "user", taskId: "task", candidate: context })).rejects.toThrow("地址已变更");
    expect(mocks.create).not.toHaveBeenCalled();
    await expect(prepareMediaProviderExecution({ userId: "user", taskId: "task", candidate: context })).rejects.toThrow("地址已变更");
    await expect(mediaExecutionRetryBlocker(task as unknown as MediaTask, "user")).resolves.toMatchObject({ code: "MEDIA_RECOVERY_ENDPOINT_CHANGED" });
    await expect(claimMediaProviderSubmission("user", "task")).rejects.toThrow("地址已变更");
    expect(mocks.update).not.toHaveBeenCalled();
  });
  it("claims submission exactly once with a database condition", async () => {
    mocks.update.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
    await claimMediaProviderSubmission("user", "task");
    await expect(claimMediaProviderSubmission("user", "task")).rejects.toMatchObject({ code: "MEDIA_PROVIDER_SUBMISSION_UNKNOWN" });
    expect(mocks.update.mock.calls[0][0].where).toMatchObject({ submissionStartedAt: null, task: { userId: "user", cancelRequestedAt: null, providerTaskId: null } });
  });
  it("checks credential revocation again after waiting for capacity", async () => {
    mocks.channel.mockResolvedValue({ id: "channel", encryptedApiKeys: encryptSecret('["replacement"]') });
    await expect(claimMediaProviderSubmission("user", "task")).rejects.toMatchObject({ code: "MEDIA_RECOVERY_CREDENTIAL_REVOKED" });
    expect(mocks.update).not.toHaveBeenCalled();
  });
  it("lets persisted output be saved without accessing the provider credential", async () => {
    expect(await mediaExecutionRetryBlocker({ ...task, hasSavedProviderOutput: true } as unknown as MediaTask, "user")).toBeNull();
    expect(mocks.saved).not.toHaveBeenCalled();
  });
  it("returns the same uncertain-submission decision for preview and mutation", async () => {
    mocks.saved.mockResolvedValue(row(true));
    expect(await mediaExecutionRetryBlocker(task as unknown as MediaTask, "user")).toMatchObject({ code: "MEDIA_PROVIDER_SUBMISSION_UNKNOWN" });
  });
  it("scopes the opaque credential reference to its channel", () => {
    expect(mediaCredentialFingerprint("channel", "original-key")).not.toBe(mediaCredentialFingerprint("other", "original-key"));
  });
});
