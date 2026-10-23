import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ reserve: vi.fn(), settle: vi.fn() }));
vi.mock("./model-charge", () => ({ reserveModelRequestCharge: mocks.reserve, settleModelRequestCharge: mocks.settle }));
import { billedLanguageModel, languageModelInputCharacters } from "./language-model";

const reportedUsage = { inputTokens: { total: 1000, noCache: 750, cacheRead: 200, cacheWrite: 50 }, outputTokens: { total: 100, text: 80, reasoning: 20 } };
const measuredUsage = { inputTokens: 1000, cachedInputTokens: 200, cacheWriteTokens: 50, outputTokens: 100, totalTokens: 1100 };
function model(parts: Array<{ type: string; [key: string]: unknown }> = [{ type: "finish", finishReason: { unified: "stop" }, usage: reportedUsage }]) {
  return billedLanguageModel({ specificationVersion: "v4", provider: "fixture", modelId: "fixture-model", supportedUrls: {},
    doGenerate: async () => ({ content: [{ type: "text", text: "response" }], finishReason: { unified: "stop" }, usage: reportedUsage, warnings: [] }),
    doStream: async () => ({ stream: new ReadableStream({ start(controller) { parts.forEach(part => controller.enqueue(part)); controller.close(); } }) }),
  } as unknown as Parameters<typeof billedLanguageModel>[0], { userId: "u", provider: "fixture" }, "fixture-model");
}
const params = { prompt: [{ role: "system" as const, content: "system" }, { role: "user" as const, content: [{ type: "text" as const, text: "hello" }] }] };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.reserve.mockResolvedValue({ id: "f", userId: "u" });
  mocks.settle.mockResolvedValue({ id: "c", amount: "0.03" });
});

describe("AI SDK wallet middleware", () => {
  it("counts textual request content and bills every generate call", async () => {
    expect(languageModelInputCharacters(params)).toBe(11);
    const wrapped = model();
    await wrapped.doGenerate(params);
    await wrapped.doGenerate(params);
    expect(mocks.reserve).toHaveBeenCalledTimes(2);
    expect(mocks.reserve).toHaveBeenCalledWith(expect.objectContaining({ usage: { requests: 1, inputCharacters: 11 } }));
    expect(mocks.settle).toHaveBeenCalledWith(expect.anything(), true, measuredUsage);
  });
  it("settles only once on stream finish", async () => {
    const result = await model().doStream(params);
    const reader = result.stream.getReader();
    while (!(await reader.read()).done) { /* consume */ }
    expect(mocks.settle).toHaveBeenCalledTimes(1);
    expect(mocks.settle).toHaveBeenCalledWith(expect.anything(), true, measuredUsage);
  });
  it("releases canceled streams and provider error events", async () => {
    const result = await model([{ type: "text-delta", id: "t", delta: "hello" }]).doStream(params);
    await result.stream.cancel();
    expect(mocks.settle).toHaveBeenLastCalledWith(expect.anything(), false);
    mocks.settle.mockClear();
    const failed = await model([{ type: "error", error: "failure" }, { type: "finish", finishReason: { unified: "stop" } }]).doStream(params);
    const reader = failed.stream.getReader();
    while (!(await reader.read()).done) { /* consume */ }
    expect(mocks.settle).toHaveBeenCalledTimes(1);
    expect(mocks.settle).toHaveBeenLastCalledWith(expect.anything(), false);
  });
  it("blocks calls when reservation fails", async () => {
    mocks.reserve.mockRejectedValue(new Error("insufficient balance"));
    await expect(model().doGenerate(params)).rejects.toThrow("insufficient balance");
    expect(mocks.settle).not.toHaveBeenCalled();
  });
  it("rejects EOF without a terminal event and releases the reservation once", async () => {
    const result = await model([{ type: "text-delta", id: "t", delta: "partial" }]).doStream(params);
    const reader = result.stream.getReader();
    expect((await reader.read()).value).toMatchObject({ delta: "partial" });
    await expect(reader.read()).rejects.toThrow("TEXT_STREAM_TERMINAL_MISSING");
    expect(mocks.settle).toHaveBeenCalledTimes(1);
    expect(mocks.settle).toHaveBeenCalledWith(expect.anything(), false);
  });
  it("rejects the SDK's synthesized unknown finish instead of billing it as success", async () => {
    const result = await model([{ type: "finish", finishReason: { unified: "other" }, usage: reportedUsage }]).doStream(params);
    await expect(result.stream.getReader().read()).rejects.toThrow("TEXT_STREAM_TERMINAL_MISSING");
    expect(mocks.settle).toHaveBeenCalledTimes(1);
    expect(mocks.settle).toHaveBeenCalledWith(expect.anything(), false);
  });
  it.each(["length", "content-filter"])("keeps measured billing but rejects incomplete %s output", async (reason) => {
    const result = await model([{ type: "finish", finishReason: { unified: reason }, usage: reportedUsage }]).doStream(params);
    await expect(result.stream.getReader().read()).rejects.toThrow("TEXT_COMPLETION_INCOMPLETE");
    expect(mocks.settle).toHaveBeenCalledTimes(1);
    expect(mocks.settle).toHaveBeenCalledWith(expect.anything(), true, measuredUsage);
  });
  it("allows a completed tool-call step without duplicating settlement", async () => {
    const result = await model([{ type: "finish", finishReason: { unified: "tool-calls" }, usage: reportedUsage }]).doStream(params);
    const reader = result.stream.getReader();
    while (!(await reader.read()).done) { /* consume */ }
    expect(mocks.settle).toHaveBeenCalledTimes(1);
    expect(mocks.settle).toHaveBeenCalledWith(expect.anything(), true, measuredUsage);
  });
  it("errors the stream when settlement fails without hanging or settling twice", async () => {
    mocks.settle.mockRejectedValue(new Error("wallet write failed"));
    const result = await model().doStream(params);
    await expect(result.stream.getReader().read()).rejects.toThrow("wallet write failed");
    expect(mocks.settle).toHaveBeenCalledTimes(1);
  });
  it.each(["missing", "late_error", "duplicate", "unfinished_input", "length", "billing"])("does not release executable tool calls on %s failure", async failure => {
    const call = { type: "tool-call", toolCallId: "call", toolName: "mutate", input: '{"prompt":"scene"}' };
    const finish = { type: "finish", finishReason: { unified: failure === "length" ? "length" : "tool-calls" }, usage: reportedUsage };
    const parts = [failure === "unfinished_input" ? { type: "tool-input-start", id: "call", toolName: "mutate" } : call, ...(failure === "duplicate" ? [call] : []), ...(failure === "missing" ? [] : [finish]), ...(failure === "late_error" ? [{ type: "error", error: new Error("late failure") }] : [])];
    if (failure === "billing") mocks.settle.mockRejectedValue(new Error("wallet failed"));
    const reader = (await model(parts).doStream(params)).stream.getReader();
    const emitted: string[] = [];
    try { while (true) { const part = await reader.read(); if (part.done) break; emitted.push(part.value.type); } } catch { /* expected transport/validation rejection */ }
    expect(emitted).not.toContain("tool-call");
    expect(mocks.settle).toHaveBeenCalledTimes(1);
  });
  it("emits signed tool metadata only after successful settlement, before finish", async () => {
    const call = { type: "tool-call", toolCallId: "call", toolName: "mutate", input: "{}", providerMetadata: { google: { thoughtSignature: "preserve" } } };
    const reader = (await model([call, { type: "finish", finishReason: { unified: "tool-calls" }, usage: reportedUsage }]).doStream(params)).stream.getReader();
    expect((await reader.read()).value).toEqual(call);
    expect(mocks.settle).toHaveBeenCalledWith(expect.anything(), true, measuredUsage);
    expect((await reader.read()).value?.type).toBe("finish");
    expect((await reader.read()).done).toBe(true);
  });
  it("does not execute buffered tools when cancellation races with successful settlement", async () => {
    const abort = new AbortController();
    let finishSettlement!: () => void;
    mocks.settle.mockImplementation(() => new Promise<void>(resolve => { finishSettlement = resolve; }));
    const reader = (await model([
      { type: "tool-call", toolCallId: "call", toolName: "mutate", input: "{}" },
      { type: "finish", finishReason: { unified: "tool-calls" }, usage: reportedUsage },
    ]).doStream({ ...params, abortSignal: abort.signal })).stream.getReader();
    const pending = reader.read();
    await vi.waitFor(() => expect(mocks.settle).toHaveBeenCalledTimes(1));
    abort.abort(new Error("user canceled")); finishSettlement();
    await expect(pending).rejects.toThrow("user canceled");
    expect(mocks.settle).toHaveBeenCalledTimes(1);
  });
});
