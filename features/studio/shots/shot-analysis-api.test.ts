import { afterEach, describe, expect, it, vi } from "vitest";
import { designStudioPanelPrompt } from "../api";
const input = { channelId: "channel", model: "vision", locale: "zh" as const };
afterEach(() => vi.unstubAllGlobals());
describe("asynchronous prompt design client", () => {
  it("submits once, polls uncached authorized workflow output, and returns a prompt candidate", async () => {
    const output = { design: { prompt: "镜头平稳移近", designNotes: [], continuitySafeguards: [] }, trace: {} };
    const fetchMock = vi.fn().mockResolvedValueOnce(Response.json({ pending: true, workflowId: "run" }, { status: 202 }))
      .mockResolvedValueOnce(Response.json({ workflow: { status: "succeeded", output } }));
    vi.stubGlobal("fetch", fetchMock);
    expect(await designStudioPanelPrompt("project", "episode", "panel", { ...input, kind: "video" })).toMatchObject({ ...output, workflowId: "run" });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({ kind: "video", async: true });
    expect(fetchMock.mock.calls[1][0]).toBe("/api/workflows/run");
    expect(fetchMock.mock.calls[1][1].cache).toBe("no-store");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
  it("retains task identity on failure and stops local waiting when dismissed", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(Response.json({ pending: true, workflowId: "run" }, { status: 202 }))
      .mockResolvedValueOnce(Response.json({ workflow: { status: "failed", error: { message: "实际模型不支持图片" } } }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(designStudioPanelPrompt("p", "e", "s", { ...input, kind: "video" })).rejects.toThrow("实际模型不支持图片 (run)");
    fetchMock.mockResolvedValueOnce(Response.json({ pending: true, workflowId: "background-run" }, { status: 202 }));
    const controller = new AbortController(); controller.abort();
    await expect(designStudioPanelPrompt("p", "e", "s", { ...input, kind: "video" }, controller.signal)).rejects.toThrow();
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});
