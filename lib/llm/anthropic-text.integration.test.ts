import { createServer, type ServerResponse } from "node:http";
import { once } from "node:events";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { PROMPT_IDS, renderPrompt } from "@/lib/prompts";
const billing = vi.hoisted(() => ({ reserve: vi.fn(), settle: vi.fn() }));
vi.mock("@/lib/billing/model-charge", () => ({ reserveModelRequestCharge: billing.reserve, settleModelRequestCharge: billing.settle }));
import { requestOpenAiStructured } from "./openai-structured";
import { createAnthropicLanguageModel } from "./anthropic-text";
import { billedLanguageModel } from "@/lib/billing/language-model";

const usage = { input_tokens: 70, cache_read_input_tokens: 20, cache_creation_input_tokens: 10, output_tokens: 15, output_tokens_details: { thinking_tokens: 5 } };
const measured = { inputTokens: 100, cachedInputTokens: 20, cacheWriteTokens: 10, outputTokens: 15, totalTokens: 115 };
const response = (stopReason: string | null = "end_turn", content: unknown[] = [{ type: "text", text: '{"value":7}' }]) => ({ id: "msg_fixture", type: "message", role: "assistant", model: "fixture-model", stop_reason: stopReason, stop_sequence: null, content, usage });
const sse = (event: { type: string; [key: string]: unknown }) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
function events(options: { terminal?: boolean; reason?: string | null; jsonTool?: boolean } = {}) {
  const jsonTool = options.jsonTool;
  return [
    { type: "message_start", message: { id: "msg_fixture", type: "message", role: "assistant", model: "fixture-model", usage, content: [] } },
    { type: "content_block_start", index: 0, content_block: jsonTool ? { type: "tool_use", id: "json_1", name: "json", input: {} } : { type: "text", text: "" } },
    { type: "content_block_delta", index: 0, delta: jsonTool ? { type: "input_json_delta", partial_json: '{"value":7}' } : { type: "text_delta", text: '{"value":7}' } },
    { type: "content_block_stop", index: 0 },
    ...(options.terminal === false ? [] : [
      { type: "message_delta", delta: { stop_reason: options.reason === undefined ? jsonTool ? "tool_use" : "end_turn" : options.reason, stop_sequence: null }, usage: { output_tokens: 15 } },
      { type: "message_stop" },
    ]),
  ].map(sse).join("");
}
let baseUrl: string;
let calls: Array<{ path: string; body: Record<string, unknown>; key?: string }> = [];
let reply: (res: ServerResponse) => void;
const server = createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  calls.push({ path: req.url!, body: JSON.parse(Buffer.concat(chunks).toString()), key: req.headers["x-api-key"] as string | undefined });
  reply(res);
});
beforeAll(async () => { server.listen(0, "127.0.0.1"); await once(server, "listening"); const addr = server.address(); if (!addr || typeof addr === "string") throw Error("fixture address"); baseUrl = `http://127.0.0.1:${addr.port}/v1`; });
afterAll(async () => { const closed = new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); server.closeAllConnections(); await closed; });
beforeEach(() => { vi.clearAllMocks(); calls = []; billing.reserve.mockResolvedValue({ id: "fixture" }); billing.settle.mockResolvedValue({ amount: "0.1" }); });
function request(overrides: Partial<Parameters<typeof requestOpenAiStructured>[0]> = {}) {
  return requestOpenAiStructured({ protocol: "anthropic", baseUrl, apiKeys: ["fixture-only"], model: "fixture-model", schema: z.object({ value: z.number() }).strict(),
    prompt: renderPrompt({ id: PROMPT_IDS.STORY_CHARACTER_ANALYSIS, variables: { source_text: "fixture", character_library: "[]" } }),
    structuredOutputMode: "json_schema", maxTransportAttempts: 3,
    fallbackProvider: { channelId: "fallback", baseUrl, apiKeys: ["fixture-only"], model: "fallback" }, ...overrides });
}

describe("Anthropic production protocol over local HTTP only", () => {
  it.each([false, true])("maps schema, system, image and measured cache totals, stream=%s", async stream => {
    reply = res => { res.writeHead(200, { "Content-Type": stream ? "text/event-stream" : "application/json" }); res.end(stream ? events() : JSON.stringify(response())); };
    const deltas: string[] = [];
    const result = await request({ stream, imageUrls: ["https://fixture.invalid/reference.png"], onTextDelta: delta => deltas.push(delta) });
    expect(result.data).toEqual({ value: 7 });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ path: "/v1/messages", key: "fixture-only", body: { model: "fixture-model", system: expect.any(Array), max_tokens: expect.any(Number), output_config: { format: { type: "json_schema", schema: expect.any(Object) } } } });
    expect(JSON.stringify(calls[0].body.messages)).toContain('"type":"image"');
    expect(JSON.stringify(calls[0].body.messages)).toContain("https://fixture.invalid/reference.png");
    expect(calls[0].body).not.toHaveProperty("response_format");
    expect(deltas.join("")).toBe('{"value":7}');
    expect(result.trace.tokenUsage).toEqual(measured);
    expect(billing.settle).toHaveBeenCalledExactlyOnceWith(expect.anything(), true, measured);
  });
  it.each([false, true])("maps schema-free JSON mode to a data-only tool, stream=%s", async stream => {
    reply = res => { res.writeHead(200, { "Content-Type": stream ? "text/event-stream" : "application/json" }); res.end(stream ? events({ jsonTool: true }) : JSON.stringify(response("tool_use", [{ type: "tool_use", id: "json_1", name: "json", input: { value: 7 } }]))); };
    const result = await request({ stream, structuredOutputMode: "json_object" });
    expect(result.data).toEqual({ value: 7 });
    expect(calls[0].body).toMatchObject({ tools: [{ name: "json", input_schema: { type: "object" } }], tool_choice: { type: "any", disable_parallel_tool_use: true } });
    expect(calls).toHaveLength(1);
    expect(billing.settle).toHaveBeenCalledExactlyOnceWith(expect.anything(), true, measured);
  });
  it.each([false, true])("rejects truncation after settling measured usage, stream=%s", async stream => {
    reply = res => { res.writeHead(200, { "Content-Type": stream ? "text/event-stream" : "application/json" }); res.end(stream ? events({ reason: "max_tokens" }) : JSON.stringify(response("max_tokens"))); };
    await expect(request({ stream })).rejects.toThrow("TEXT_COMPLETION_INCOMPLETE");
    expect(calls).toHaveLength(1);
    expect(billing.settle).toHaveBeenCalledExactlyOnceWith(expect.anything(), true, measured);
  });
  it.each(["missing_stop", "missing_reason", "unknown_reason", "malformed", "stream_error"])("rejects invalid stream %s without replay", async kind => {
    reply = res => { res.writeHead(200, { "Content-Type": "text/event-stream" }); res.end(kind === "missing_stop" ? events({ terminal: false }) : kind === "missing_reason" ? events({ reason: null }) : kind === "unknown_reason" ? events({ reason: "future_unknown" }) : events({ terminal: false }) + (kind === "malformed" ? 'data: {bad}\n\n' : sse({ type: "error", error: { type: "overloaded_error", message: "fixture-only" } }))); };
    await expect(request()).rejects.toThrow("ANTHROPIC_REQUEST_FAILED");
    expect(calls).toHaveLength(1);
    expect(billing.settle).toHaveBeenCalledExactlyOnceWith(expect.anything(), false);
  });
  it.each([401, 400, 429, 500])("surfaces HTTP %s without retries or protocol fallback", async status => {
    reply = res => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify({ type: "error", error: { type: "invalid_request_error", message: "fixture-only" } })); };
    await expect(request()).rejects.toThrow(`ANTHROPIC_REQUEST_FAILED:${status}`);
    expect(calls).toHaveLength(1);
    expect(billing.settle).toHaveBeenCalledExactlyOnceWith(expect.anything(), false);
  });
  it("does not replay a socket reset even with transport attempts and fallback configured", async () => {
    reply = res => res.destroy();
    await expect(request()).rejects.toThrow("ANTHROPIC_REQUEST_FAILED");
    expect(calls).toHaveLength(1);
    expect(billing.settle).toHaveBeenCalledExactlyOnceWith(expect.anything(), false);
  });
  it("rejects timeout after output without replay", async () => {
    reply = res => { res.writeHead(200, { "Content-Type": "text/event-stream" }); res.write(events({ terminal: false })); };
    await expect(request({ timeoutMs: 150 })).rejects.toThrow("ANTHROPIC_REQUEST_FAILED");
    expect(calls).toHaveLength(1);
    expect(billing.settle).toHaveBeenCalledExactlyOnceWith(expect.anything(), false);
  });
  it("does not invent missing provider usage", async () => {
    reply = res => { res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ...response(), usage: undefined })); };
    await expect(request({ stream: false })).rejects.toThrow("ANTHROPIC_REQUEST_FAILED");
    expect(billing.settle).toHaveBeenCalledExactlyOnceWith(expect.anything(), false);
  });
  it("rejects an empty completed response without switching channels", async () => {
    reply = res => { res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify(response("end_turn", []))); };
    await expect(request({ stream: false })).rejects.toThrow("TEXT_COMPLETION_INCOMPLETE");
    expect(calls).toHaveLength(1);
    expect(billing.settle).toHaveBeenCalledExactlyOnceWith(expect.anything(), false);
  });
  it("retains local schema validation after successful billing", async () => {
    reply = res => { res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify(response("end_turn", [{ type: "text", text: '{"value":"invalid"}' }]))); };
    await expect(request({ stream: false })).rejects.toThrow("STRUCTURED_SCHEMA_INVALID");
    expect(calls).toHaveLength(1);
    expect(billing.settle).toHaveBeenCalledExactlyOnceWith(expect.anything(), true, measured);
  });
  it("passes chat tool definitions, calls and results through the same adapter", async () => {
    reply = res => { res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify(response("tool_use", [{ type: "tool_use", id: "call_1", name: "lookup", input: { id: "x" } }]))); };
    const model = createAnthropicLanguageModel({ baseUrl, apiKey: "fixture-only", model: "fixture-model" });
    const result = await model.doGenerate({ prompt: [{ role: "user", content: [{ type: "text", text: "lookup" }] }], tools: [{ type: "function", name: "lookup", inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] } }] });
    expect(result.finishReason.unified).toBe("tool-calls");
    expect(result.content).toContainEqual(expect.objectContaining({ type: "tool-call", toolCallId: "call_1", toolName: "lookup", input: '{"id":"x"}' }));
    expect(calls[0].body.tools).toEqual([expect.objectContaining({ name: "lookup" })]);
    reply = res => { res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify(response())); };
    await model.doGenerate({ prompt: [
      { role: "assistant", content: [{ type: "tool-call", toolCallId: "call_1", toolName: "lookup", input: { id: "x" } }] },
      { role: "tool", content: [{ type: "tool-result", toolCallId: "call_1", toolName: "lookup", output: { type: "text", value: "found" } }] },
    ] });
    expect(JSON.stringify(calls[1].body.messages)).toContain('"type":"tool_result"');
    expect(JSON.stringify(calls[1].body.messages)).toContain('"tool_use_id":"call_1"');
  });
  it("uses the same measured totals for billed chat streams", async () => {
    reply = res => { res.writeHead(200, { "Content-Type": "text/event-stream" }); res.end(events()); };
    const model = billedLanguageModel(createAnthropicLanguageModel({ baseUrl, apiKey: "fixture-only", model: "fixture-model" }), { userId: "fixture", provider: "fixture" }, "fixture-model");
    const result = await model.doStream({ prompt: [{ role: "user", content: [{ type: "text", text: "fixture" }] }] });
    const reader = result.stream.getReader();
    while (!(await reader.read()).done) { /* consume real SDK output */ }
    expect(billing.settle).toHaveBeenCalledExactlyOnceWith(expect.anything(), true, measured);
  });
});
