import { createServer, type ServerResponse } from "node:http";
import { once } from "node:events";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { PROMPT_IDS, renderPrompt } from "@/lib/prompts";
const billing = vi.hoisted(() => ({ reserve: vi.fn(), settle: vi.fn() }));
vi.mock("@/lib/billing/model-charge", () => ({ reserveModelRequestCharge: billing.reserve, settleModelRequestCharge: billing.settle }));
import { requestOpenAiStructured } from "./openai-structured";
import { createResponsesLanguageModel } from "./responses-model";
import { billedLanguageModel } from "@/lib/billing/language-model";

const usage = { input_tokens: 100, input_tokens_details: { cached_tokens: 20 }, output_tokens: 15, output_tokens_details: { reasoning_tokens: 5 }, total_tokens: 115 };
const output = [{ type: "message", id: "msg_fixture", role: "assistant", status: "completed", content: [{ type: "output_text", text: '{"value":7}', annotations: [] }] }];
const response = (status = "completed") => ({ id: "resp_fixture", created_at: 1, model: "fixture-model", status, output, usage, ...(status === "incomplete" ? { incomplete_details: { reason: "max_output_tokens" } } : {}) });
const sse = (payload: unknown) => `data: ${JSON.stringify(payload)}\n\n`;
function events(terminal = "completed") {
  return [
    { type: "response.created", response: { id: "resp_fixture", created_at: 1, model: "fixture-model" } },
    { type: "response.output_item.added", output_index: 0, item: { type: "message", id: "msg_fixture" } },
    { type: "response.output_text.delta", item_id: "msg_fixture", output_index: 0, delta: '{"value":7}' },
    ...(terminal ? [{ type: `response.${terminal}`, response: response(terminal) }] : []),
  ].map(sse).join("");
}
let baseUrl: string;
let calls: Array<{ path: string; body: Record<string, unknown> }> = [];
let reply: (res: ServerResponse) => void;
const server = createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  calls.push({ path: req.url!, body: JSON.parse(Buffer.concat(chunks).toString()) });
  reply(res);
});
beforeAll(async () => { server.listen(0, "127.0.0.1"); await once(server, "listening"); const addr = server.address(); if (!addr || typeof addr === "string") throw Error("fixture address"); baseUrl = `http://127.0.0.1:${addr.port}/v1`; });
afterAll(async () => { const closed = new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); server.closeAllConnections(); await closed; });
beforeEach(() => { vi.clearAllMocks(); calls = []; billing.reserve.mockResolvedValue({ id: "fixture" }); billing.settle.mockResolvedValue({ amount: "0.1" }); });
function request(overrides: Partial<Parameters<typeof requestOpenAiStructured>[0]> = {}) {
  return requestOpenAiStructured({ protocol: "openai-responses", baseUrl, apiKeys: ["fixture-only"], model: "fixture-model", schema: z.object({ value: z.number() }).strict(),
    prompt: renderPrompt({ id: PROMPT_IDS.STORY_CHARACTER_ANALYSIS, variables: { source_text: "fixture", character_library: "[]" } }),
    structuredOutputMode: "json_schema", maxTransportAttempts: 3,
    fallbackProvider: { channelId: "fallback", baseUrl, apiKeys: ["fixture-only"], model: "fallback" }, ...overrides });
}

describe("Responses protocol over local HTTP only", () => {
  it.each([false, true])("maps structured requests and measured cached/reasoning usage, stream=%s", async stream => {
    reply = res => { res.writeHead(200, { "Content-Type": stream ? "text/event-stream" : "application/json" }); res.end(stream ? events() : JSON.stringify(response())); };
    const deltas: string[] = [];
    const result = await request({ stream, imageUrls: ["https://fixture.invalid/reference.png"], onTextDelta: delta => deltas.push(delta) });
    expect(result.data).toEqual({ value: 7 });
    expect(calls).toHaveLength(1);
    expect(calls[0].path).toBe("/v1/responses");
    expect(calls[0].body).toMatchObject({ model: "fixture-model", store: false, text: { format: { type: "json_schema", strict: true } }, input: expect.any(Array) });
    expect(JSON.stringify(calls[0].body.input)).toContain('"type":"input_image"');
    expect(JSON.stringify(calls[0].body.input)).toContain("https://fixture.invalid/reference.png");
    expect(calls[0].body).not.toHaveProperty("response_format");
    expect(deltas.join("")).toBe('{"value":7}');
    expect(result.trace.tokenUsage).toEqual({ inputTokens: 100, cachedInputTokens: 20, outputTokens: 15, totalTokens: 115 });
    expect(billing.settle).toHaveBeenCalledTimes(1);
  });
  it.each([false, true])("rejects incomplete results while retaining actual usage, stream=%s", async stream => {
    reply = res => { res.writeHead(200, { "Content-Type": stream ? "text/event-stream" : "application/json" }); res.end(stream ? events("incomplete") : JSON.stringify(response("incomplete"))); };
    await expect(request({ stream })).rejects.toThrow("TEXT_COMPLETION_INCOMPLETE");
    expect(calls).toHaveLength(1);
    expect(billing.settle).toHaveBeenCalledWith(expect.anything(), true, expect.objectContaining({ outputTokens: 15 }));
  });
  it("rejects a stream with content but no completed event without fallback", async () => {
    reply = res => { res.writeHead(200, { "Content-Type": "text/event-stream" }); res.end(events("")); };
    await expect(request()).rejects.toThrow("TEXT_STREAM_TERMINAL_MISSING");
    expect(calls).toHaveLength(1);
    expect(billing.settle).toHaveBeenCalledExactlyOnceWith(expect.anything(), false);
  });
  it("rejects an incomplete event with no reason even if the SDK would normalize it to stop", async () => {
    reply = res => { res.writeHead(200, { "Content-Type": "text/event-stream" }); res.end(events("incomplete").replace('"incomplete_details":{"reason":"max_output_tokens"}', '"incomplete_details":null')); };
    await expect(request()).rejects.toThrow("TEXT_COMPLETION_INCOMPLETE");
    expect(calls).toHaveLength(1);
    expect(billing.settle).toHaveBeenCalledExactlyOnceWith(expect.anything(), false);
  });
  it("passes explicit function definitions and tool results through the chat adapter", async () => {
    reply = res => { res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ...response(), output: [{ type: "function_call", id: "fc_1", call_id: "call_1", name: "lookup", arguments: '{"id":"x"}' }] })); };
    const model = createResponsesLanguageModel({ baseUrl, apiKey: "fixture-only", model: "fixture-model" });
    const result = await model.doGenerate({ prompt: [{ role: "user", content: [{ type: "text", text: "lookup" }] }], tools: [{ type: "function", name: "lookup", inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"], additionalProperties: false } }] });
    expect(result.finishReason.unified).toBe("tool-calls");
    expect(result.content).toContainEqual(expect.objectContaining({ type: "tool-call", toolCallId: "call_1", toolName: "lookup", input: '{"id":"x"}' }));
    expect(calls[0].body.tools).toEqual([expect.objectContaining({ type: "function", name: "lookup" })]);
    reply = res => { res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify(response())); };
    await model.doGenerate({ prompt: [
      { role: "assistant", content: [{ type: "tool-call", toolCallId: "call_1", toolName: "lookup", input: { id: "x" } }] },
      { role: "tool", content: [{ type: "tool-result", toolCallId: "call_1", toolName: "lookup", output: { type: "text", value: "found" } }] },
    ] });
    expect(calls[1].body.input).toContainEqual(expect.objectContaining({ type: "function_call_output", call_id: "call_1", output: "found" }));
  });
  it.each([401, 400, 429, 500])("surfaces HTTP %s with no automatic replay or Chat fallback", async status => {
    reply = res => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify({ error: { message: "fixture error", type: "fixture", code: "fixture" } })); };
    await expect(request()).rejects.toThrow(`RESPONSES_REQUEST_FAILED:${status}`);
    expect(calls).toHaveLength(1);
    expect(billing.settle).toHaveBeenCalledExactlyOnceWith(expect.anything(), false);
  });
  it("rejects timeout after partial output without replay", async () => {
    reply = res => { res.writeHead(200, { "Content-Type": "text/event-stream" }); res.write(events("")); };
    await expect(request({ timeoutMs: 150 })).rejects.toThrow("RESPONSES_REQUEST_FAILED");
    expect(calls).toHaveLength(1);
    expect(billing.settle).toHaveBeenCalledExactlyOnceWith(expect.anything(), false);
  });
  it("does not replay a socket reset hidden in the wrapped error cause", async () => {
    reply = res => res.destroy();
    await expect(request()).rejects.toThrow("RESPONSES_REQUEST_FAILED");
    expect(calls).toHaveLength(1);
    expect(billing.settle).toHaveBeenCalledExactlyOnceWith(expect.anything(), false);
  });
  it("keeps local schema validation after successful provider completion", async () => {
    reply = res => { res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify(response()).replace('{\\"value\\":7}', '{\\"value\\":\\"invalid\\"}')); };
    await expect(request({ stream: false })).rejects.toThrow("STRUCTURED_SCHEMA_INVALID");
    expect(calls).toHaveLength(1);
    expect(billing.settle).toHaveBeenCalledTimes(1);
  });
  it("uses the same explicit Responses model and measured billing for chat", async () => {
    reply = res => { res.writeHead(200, { "Content-Type": "text/event-stream" }); res.end(events()); };
    const model = billedLanguageModel(createResponsesLanguageModel({ baseUrl, apiKey: "fixture-only", model: "fixture-model" }), { userId: "fixture", provider: "fixture" }, "fixture-model");
    const result = await model.doStream({ prompt: [{ role: "user", content: [{ type: "text", text: "fixture" }] }] });
    const reader = result.stream.getReader();
    while (!(await reader.read()).done) { /* consume actual adapter events */ }
    expect(calls[0].path).toBe("/v1/responses");
    expect(calls[0].body.store).toBe(false);
    expect(billing.settle).toHaveBeenCalledExactlyOnceWith(expect.anything(), true, { inputTokens: 100, cachedInputTokens: 20, outputTokens: 15, totalTokens: 115 });
  });
});
