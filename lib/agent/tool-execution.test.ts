import { describe, expect, it, vi } from "vitest";
import { createToolExecutionGuard } from "./tool-execution";
import { imageToolInputSchema, imageToolOutputSchema, videoToolInputSchema, videoToolOutputSchema } from "./media-tool-contract";

describe("server-owned tool execution per chat turn", () => {
  it("shares one execution for concurrent duplicate IDs and equal inputs with new IDs", async () => {
    const guard = createToolExecutionGuard();
    const execute = vi.fn(async () => ({ mediaTaskId: "existing" }));
    const results = await Promise.all([
      guard.run("image", { prompt: "scene", count: 1 }, "call-1", execute),
      guard.run("image", { count: 1, prompt: "scene" }, "call-1", execute),
      guard.run("image", { prompt: "scene", count: 1 }, "call-2", execute),
    ]);
    expect(execute).toHaveBeenCalledTimes(1);
    expect(results).toEqual(Array(3).fill({ mediaTaskId: "existing" }));
  });
  it("rejects a changed input/name under an existing call ID", async () => {
    const guard = createToolExecutionGuard(); const execute = vi.fn(async () => "done");
    await guard.run("image", { prompt: "a" }, "call", execute);
    await expect(guard.run("image", { prompt: "b" }, "call", execute)).rejects.toThrow("TOOL_CALL_ID_CONFLICT");
    await expect(guard.run("video", { prompt: "a" }, "call", execute)).rejects.toThrow("TOOL_CALL_ID_CONFLICT");
    expect(execute).toHaveBeenCalledTimes(1);
  });
  it("retains uncertain failure and blocks queued or changed operations without replay", async () => {
    const guard = createToolExecutionGuard(); const execute = vi.fn(async () => { throw new Error("Task exists; result unknown"); });
    const other = vi.fn(async () => "must not execute");
    const outcomes = await Promise.allSettled([
      guard.run("image", { prompt: "a" }, "one", execute),
      guard.run("image", { prompt: "b" }, "two", other),
      guard.run("video", { prompt: "c" }, "three", other),
    ]);
    expect(outcomes.every(outcome => outcome.status === "rejected")).toBe(true);
    await expect(guard.run("image", { prompt: "a" }, "four", execute)).rejects.toThrow("Task exists");
    expect(execute).toHaveBeenCalledTimes(1); expect(other).not.toHaveBeenCalled();
  });
  it("isolates new user turns and does not trust supplied history as a stored result", async () => {
    const execute = vi.fn(async () => "done");
    await createToolExecutionGuard().run("image", { prompt: "a" }, "call", execute);
    await createToolExecutionGuard().run("image", { prompt: "a" }, "call", execute);
    expect(execute).toHaveBeenCalledTimes(2);
  });
  it.each([{ prompt: " " }, { prompt: 1 }, { prompt: "x", count: 1.5 }, { prompt: "x", count: 5 }, { prompt: "x", channelId: "unauthorized" }])("rejects invalid tool input %j", input => {
    expect(imageToolInputSchema.safeParse(input).success).toBe(false);
  });
  it("validates concrete media results while preserving task and provider metadata", () => {
    expect(videoToolInputSchema.safeParse({ prompt: "x", duration: 10 }).success).toBe(false);
    expect(imageToolOutputSchema.safeParse({ status: "success", mediaTaskId: "t", images: [] }).success).toBe(false);
    expect(videoToolOutputSchema.safeParse({ status: "success", mediaTaskId: "t", url: "" }).success).toBe(false);
    const result = { status: "success", mediaTaskId: "t", images: [{ url: "/api/media/assets/a" }], safetyRetry: { originalTaskId: "old" } };
    expect(imageToolOutputSchema.parse(result)).toEqual(result);
  });
});
