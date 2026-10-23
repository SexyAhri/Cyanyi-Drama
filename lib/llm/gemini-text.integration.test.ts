import { createServer, type ServerResponse } from "node:http";
import { once } from "node:events";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { PROMPT_IDS, renderPrompt } from "@/lib/prompts";
const billing = vi.hoisted(() => ({ reserve: vi.fn(), settle: vi.fn() }));
vi.mock("@/lib/billing/model-charge", () => ({ reserveModelRequestCharge: billing.reserve, settleModelRequestCharge: billing.settle }));
import { requestOpenAiStructured } from "./openai-structured";
import { createGeminiLanguageModel } from "./gemini-model";
import { billedLanguageModel } from "@/lib/billing/language-model";

const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=";
const usage = { promptTokenCount: 100, cachedContentTokenCount: 20, candidatesTokenCount: 10, thoughtsTokenCount: 5, totalTokenCount: 115 };
const measured = { inputTokens: 100, cachedInputTokens: 20, outputTokens: 15, totalTokens: 115 };
const response = (finishReason: string | null = "STOP", parts: unknown[] = [{ text: "internal", thought: true }, { text: '{"value":7}' }]) => ({ responseId: "fixture-response", candidates: [{ index: 0, content: { role: "model", parts }, finishReason }], usageMetadata: usage });
const sse = (value: unknown) => `data: ${JSON.stringify(value)}\n\n`;
function events(reason: string | null = "STOP") {
  return sse({ responseId: "fixture-response", candidates: [{ content: { role: "model", parts: [{ text: "internal", thought: true }, { text: '{"value":7}' }] } }] })
    + (reason === null ? "" : sse({ candidates: [{ finishReason: reason }] }))
    + sse({ usageMetadata: usage });
}
let baseUrl: string;
let calls: Array<{ path: string; body: Record<string, unknown>; key?: string }> = [];
let imageCalls: string[] = [];
let reply: (res: ServerResponse) => void;
const server = createServer(async (req, res) => {
  if (req.method === "GET") {
    imageCalls.push(req.url!);
    if (req.url === "/oversized") { res.writeHead(200, { "Content-Type": "image/png", "Content-Length": 21 * 1024 * 1024 }); res.end(); }
    else if (req.url === "/invalid-image") { res.writeHead(200, { "Content-Type": "image/png" }); res.end("not image bytes"); }
    else if (req.url === "/missing-image") { res.writeHead(404); res.end(); }
    else { res.writeHead(200, { "Content-Type": "application/octet-stream" }); res.end(Buffer.from(png, "base64")); }
    return;
  }
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  calls.push({ path: req.url!, body: JSON.parse(Buffer.concat(chunks).toString()), key: req.headers["x-goog-api-key"] as string | undefined });
  reply(res);
});
beforeAll(async () => { server.listen(0, "127.0.0.1"); await once(server, "listening"); const addr = server.address(); if (!addr || typeof addr === "string") throw Error("fixture address"); baseUrl = `http://127.0.0.1:${addr.port}/v1beta`; });
afterAll(async () => { const closed = new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); server.closeAllConnections(); await closed; });
beforeEach(() => { vi.clearAllMocks(); calls = []; imageCalls = []; billing.reserve.mockResolvedValue({ id: "fixture" }); billing.settle.mockResolvedValue({ amount: "0.1" }); });
function request(overrides: Partial<Parameters<typeof requestOpenAiStructured>[0]> = {}) {
  return requestOpenAiStructured({ protocol: "google-gemini", baseUrl, apiKeys: ["fixture-only"], model: "fixture-model", schema: z.object({ value: z.number() }).strict(),
    prompt: renderPrompt({ id: PROMPT_IDS.STORY_CHARACTER_ANALYSIS, variables: { source_text: "fixture", character_library: "[]" } }),
    structuredOutputMode: "json_schema", maxTransportAttempts: 3,
    fallbackProvider: { channelId: "fallback", baseUrl, apiKeys: ["fixture-only"], model: "fallback" }, ...overrides });
}

describe("Gemini production protocol over local HTTP only", () => {
  it.each([false, true])("maps schema, system, signed images and cached/reasoning usage, stream=%s", async stream => {
    reply = res => { res.writeHead(200, { "Content-Type": stream ? "text/event-stream" : "application/json" }); res.end(stream ? events() : JSON.stringify(response())); };
    const deltas: string[] = [];
    const imageUrl = new URL("/reference?signature=fixture", baseUrl).href;
    const result = await request({ stream, imageUrls: [imageUrl], onTextDelta: delta => deltas.push(delta) });
    expect(result.data).toEqual({ value: 7 });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ path: `/v1beta/models/fixture-model:${stream ? "streamGenerateContent?alt=sse" : "generateContent"}`, key: "fixture-only", body: { systemInstruction: { parts: expect.any(Array) }, generationConfig: { responseMimeType: "application/json", responseSchema: { type: "object", properties: { value: { type: "number" } }, required: ["value"] } } } });
    expect(JSON.stringify(calls[0].body.contents)).toContain(JSON.stringify({ inlineData: { mimeType: "image/png", data: png } }));
    expect(JSON.stringify(calls[0].body)).not.toContain("signature=fixture");
    expect(imageCalls).toEqual(["/reference?signature=fixture"]);
    expect(deltas.join("")).toBe('{"value":7}');
    expect(result.trace.tokenUsage).toEqual(measured);
    expect(billing.settle).toHaveBeenCalledExactlyOnceWith(expect.anything(), true, measured);
  });
  it("keeps JSON object mode distinct from JSON schema and accepts data images", async () => {
    reply = res => { res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify(response())); };
    const result = await request({ stream: false, structuredOutputMode: "json_object", imageUrls: [`data:image/png;base64,${png}`] });
    expect(result.data).toEqual({ value: 7 });
    expect(calls[0].body.generationConfig).toMatchObject({ responseMimeType: "application/json" });
    expect(calls[0].body.generationConfig).not.toHaveProperty("responseSchema");
    expect(imageCalls).toHaveLength(0);
  });
  it.each(["oversized", "invalid-image", "missing-image"])("rejects %s before making a model request", async path => {
    await expect(request({ imageUrls: [new URL(`/${path}`, baseUrl).href] })).rejects.toThrow("GEMINI_IMAGE");
    expect(calls).toHaveLength(0);
    expect(imageCalls).toHaveLength(1);
    expect(billing.settle).toHaveBeenCalledExactlyOnceWith(expect.anything(), false);
  });
  it.each([false, true])("settles reported usage but rejects truncation, stream=%s", async stream => {
    reply = res => { res.writeHead(200, { "Content-Type": stream ? "text/event-stream" : "application/json" }); res.end(stream ? events("MAX_TOKENS") : JSON.stringify(response("MAX_TOKENS"))); };
    await expect(request({ stream })).rejects.toThrow("TEXT_COMPLETION_INCOMPLETE");
    expect(calls).toHaveLength(1);
    expect(billing.settle).toHaveBeenCalledExactlyOnceWith(expect.anything(), true, measured);
  });
  it("rejects a safety finish and keeps its reported usage", async () => {
    reply = res => { res.writeHead(200, { "Content-Type": "text/event-stream" }); res.end(events("SAFETY")); };
    await expect(request()).rejects.toThrow("TEXT_COMPLETION_INCOMPLETE");
    expect(billing.settle).toHaveBeenCalledExactlyOnceWith(expect.anything(), true, measured);
  });
  it("does not treat malformed function termination as a successful request", async () => {
    reply = res => { res.writeHead(200, { "Content-Type": "text/event-stream" }); res.end(events("MALFORMED_FUNCTION_CALL")); };
    await expect(request()).rejects.toThrow("TEXT_COMPLETION_INCOMPLETE");
    expect(billing.settle).toHaveBeenCalledExactlyOnceWith(expect.anything(), false);
  });
  it.each(["missing_stop", "unknown_reason", "malformed", "error_after_stop", "extra_text_after_stop", "blocked_prompt"])("rejects %s without replay", async kind => {
    reply = res => {
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      res.end(kind === "missing_stop" ? events(null) : kind === "unknown_reason" ? events("future_unknown") : kind === "malformed" ? events(null) + 'data: {bad}\n\n' : kind === "blocked_prompt" ? sse({ promptFeedback: { blockReason: "SAFETY" } }) : events() + sse(kind === "error_after_stop" ? { error: { code: 500, message: "late failure" } } : { candidates: [{ content: { parts: [{ text: "late output" }] } }] }));
    };
    await expect(request()).rejects.toThrow("GEMINI_REQUEST_FAILED");
    expect(calls).toHaveLength(1);
    expect(billing.settle).toHaveBeenCalledExactlyOnceWith(expect.anything(), false);
  });
  it.each([401, 400, 429, 500])("surfaces HTTP %s without retries or protocol fallback", async status => {
    reply = res => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify({ error: { code: status, message: "fixture-only", status: "INVALID_ARGUMENT" } })); };
    await expect(request()).rejects.toThrow(`GEMINI_REQUEST_FAILED:${status}`);
    expect(calls).toHaveLength(1);
    expect(billing.settle).toHaveBeenCalledExactlyOnceWith(expect.anything(), false);
  });
  it("does not replay a socket reset hidden in the wrapped cause", async () => {
    reply = res => res.destroy();
    await expect(request()).rejects.toThrow("GEMINI_REQUEST_FAILED");
    expect(calls).toHaveLength(1);
  });
  it("rejects timeout after output without replay", async () => {
    reply = res => { res.writeHead(200, { "Content-Type": "text/event-stream" }); res.write(events(null)); };
    await expect(request({ timeoutMs: 150 })).rejects.toThrow("GEMINI_REQUEST_FAILED");
    expect(calls).toHaveLength(1);
    expect(billing.settle).toHaveBeenCalledExactlyOnceWith(expect.anything(), false);
  });
  it.each([undefined, {}, { promptTokenCount: 100 }, { candidatesTokenCount: 15 }, { ...usage, cachedContentTokenCount: 101 }])("preserves incomplete or invalid usage as unknown: %j", async metadata => {
    reply = res => { res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ ...response(), usageMetadata: metadata })); };
    const result = await request({ stream: false });
    expect(result.trace.tokenUsage).toBeNull();
    expect(billing.settle).toHaveBeenCalledExactlyOnceWith(expect.anything(), true, null);
  });
  it.each([false, true])("rejects multiple candidates without silently taking the first, stream=%s", async stream => {
    const value = response(); value.candidates.push({ ...value.candidates[0], index: 1 });
    reply = res => { res.writeHead(200, { "Content-Type": stream ? "text/event-stream" : "application/json" }); res.end(stream ? sse(value) : JSON.stringify(value)); };
    await expect(request({ stream })).rejects.toThrow();
    expect(calls).toHaveLength(1);
    expect(billing.settle).toHaveBeenCalledExactlyOnceWith(expect.anything(), false);
  });
  it.each([false, true])("rejects unexpected generated media in text production, stream=%s", async stream => {
    const value = response("STOP", [{ text: '{"value":7}' }, { inlineData: { mimeType: "image/png", data: png } }]);
    reply = res => { res.writeHead(200, { "Content-Type": stream ? "text/event-stream" : "application/json" }); res.end(stream ? sse(value) : JSON.stringify(value)); };
    await expect(request({ stream })).rejects.toThrow("TEXT_COMPLETION_INCOMPLETE");
    expect(calls).toHaveLength(1);
    expect(billing.settle).toHaveBeenCalledExactlyOnceWith(expect.anything(), false);
  });
  it("preserves missing streaming usage as unknown", async () => {
    reply = res => { res.writeHead(200, { "Content-Type": "text/event-stream" }); res.end(sse({ ...response(), usageMetadata: { promptTokenCount: 100 } })); };
    expect((await request()).trace.tokenUsage).toBeNull();
    expect(billing.settle).toHaveBeenCalledExactlyOnceWith(expect.anything(), true, null);
  });
  it("retains local full schema validation after successful provider completion", async () => {
    reply = res => { res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify(response("STOP", [{ text: '{"value":7,"extra":true}' }]))); };
    await expect(request({ stream: false })).rejects.toThrow("STRUCTURED_SCHEMA_INVALID");
    expect(calls).toHaveLength(1);
    expect(billing.settle).toHaveBeenCalledExactlyOnceWith(expect.anything(), true, measured);
  });
  it("preserves chat function calls, thought signatures and tool results", async () => {
    reply = res => { res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify(response("STOP", [{ functionCall: { id: "call_1", name: "lookup", args: { id: "x" } }, thoughtSignature: "fixture-signature" }]))); };
    const model = createGeminiLanguageModel({ baseUrl, apiKey: "fixture-only", model: "fixture-model" });
    const result = await model.doGenerate({ prompt: [{ role: "user", content: [{ type: "text", text: "lookup" }] }], tools: [{ type: "function", name: "lookup", inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] } }] });
    expect(result.finishReason.unified).toBe("tool-calls");
    const call = result.content.find(part => part.type === "tool-call")!;
    expect(call).toMatchObject({ toolCallId: "call_1", toolName: "lookup", input: '{"id":"x"}' });
    expect(calls[0].body.tools).toMatchObject([{ functionDeclarations: [{ name: "lookup" }] }]);
    reply = res => { res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify(response())); };
    await model.doGenerate({ prompt: [
      { role: "assistant", content: [{ type: "tool-call", toolCallId: "call_1", toolName: "lookup", input: { id: "x" }, providerOptions: call.providerMetadata }] },
      { role: "tool", content: [{ type: "tool-result", toolCallId: "call_1", toolName: "lookup", output: { type: "text", value: "found" } }] },
    ] });
    expect(JSON.stringify(calls[1].body.contents)).toContain('"thoughtSignature":"fixture-signature"');
    expect(JSON.stringify(calls[1].body.contents)).toContain('"functionResponse"');
    expect(JSON.stringify(calls[1].body.contents)).toContain('"found"');
  });
  it("uses the same measured totals for billed chat streams", async () => {
    reply = res => { res.writeHead(200, { "Content-Type": "text/event-stream" }); res.end(events()); };
    const model = billedLanguageModel(createGeminiLanguageModel({ baseUrl, apiKey: "fixture-only", model: "fixture-model" }), { userId: "fixture", provider: "fixture" }, "fixture-model");
    const result = await model.doStream({ prompt: [{ role: "user", content: [{ type: "text", text: "fixture" }] }] });
    const reader = result.stream.getReader();
    while (!(await reader.read()).done) { /* consume actual SDK output */ }
    expect(billing.settle).toHaveBeenCalledExactlyOnceWith(expect.anything(), true, measured);
  });
});
