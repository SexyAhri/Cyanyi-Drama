import { createServer } from "node:http";
import { once } from "node:events";
import { beforeAll, afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { streamText, tool, isStepCount } from "ai";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { createResponsesLanguageModel } from "./responses-model";
import { createAnthropicLanguageModel } from "./anthropic-text";
import { createGeminiLanguageModel } from "./gemini-model";
import { createToolExecutionGuard } from "@/lib/agent/tool-execution";
import { imageToolInputSchema, imageToolOutputSchema } from "@/lib/agent/media-tool-contract";
const billing = vi.hoisted(() => ({ reserve: vi.fn(), settle: vi.fn() }));
vi.mock("@/lib/billing/model-charge", () => ({ reserveModelRequestCharge: billing.reserve, settleModelRequestCharge: billing.settle }));
import { billedLanguageModel } from "@/lib/billing/language-model";

const protocols = ["chat", "responses", "anthropic", "gemini"] as const;
type Protocol = typeof protocols[number];
let protocol: Protocol, mode: string, baseUrl: string, calls: unknown[] = [];
const sse = (event: Record<string, unknown>) => `${event.type ? `event: ${event.type}\n` : ""}data: ${JSON.stringify(event)}\n\n`;
function events(callId: string, useTool: boolean) {
  const input = mode === "invalid_input" ? { prompt: "scene", count: 1.5 } : { prompt: "scene" };
  const terminal = mode !== "missing";
  const late = mode === "late_error";
  const usage = { input_tokens: 100, output_tokens: 20 };
  if (protocol === "chat") return sse({ id: "chat", choices: [{ index: 0, delta: useTool ? { tool_calls: [{ index: 0, id: callId, type: "function", function: { name: "image_generation", arguments: JSON.stringify(input) } }] } : { content: "done" } }] })
    + (terminal ? sse({ choices: [{ index: 0, delta: {}, finish_reason: useTool ? "tool_calls" : "stop" }], usage: { prompt_tokens: 100, completion_tokens: 20 } }) : "")
    + (late ? sse({ error: { message: "late failure", type: "server_error", code: "500" } }) : terminal ? "data: [DONE]\n\n" : "");
  if (protocol === "responses") {
    const item = useTool ? { type: "function_call", id: "fc", call_id: callId, name: "image_generation", arguments: JSON.stringify(input), status: "completed" } : { type: "message", id: "msg", role: "assistant", content: [{ type: "output_text", text: "done", annotations: [] }] };
    return sse({ type: "response.created", response: { id: "response", created_at: 1, model: "fixture" } })
      + sse({ type: "response.output_item.added", output_index: 0, item: useTool ? { ...item, arguments: "" } : item })
      + (useTool ? sse({ type: "response.function_call_arguments.delta", item_id: "fc", output_index: 0, delta: JSON.stringify(input) }) : sse({ type: "response.output_text.delta", item_id: "msg", output_index: 0, delta: "done" }))
      + sse({ type: "response.output_item.done", output_index: 0, item })
      + (terminal ? sse({ type: "response.completed", response: { id: "response", status: "completed", created_at: 1, model: "fixture", output: [item], usage } }) : "")
      + (late ? sse({ type: "error", code: "server_error", message: "late failure", param: null, sequence_number: 99 }) : "");
  }
  if (protocol === "anthropic") return [
    { type: "message_start", message: { id: "msg", type: "message", role: "assistant", model: "fixture", usage, content: [] } },
    { type: "content_block_start", index: 0, content_block: useTool ? { type: "tool_use", id: callId, name: "image_generation", input: {} } : { type: "text", text: "" } },
    { type: "content_block_delta", index: 0, delta: useTool ? { type: "input_json_delta", partial_json: JSON.stringify(input) } : { type: "text_delta", text: "done" } },
    { type: "content_block_stop", index: 0 },
    ...(terminal ? [{ type: "message_delta", delta: { stop_reason: useTool ? "tool_use" : "end_turn", stop_sequence: null }, usage: { output_tokens: 20 } }, { type: "message_stop" }] : []),
    ...(late ? [{ type: "error", error: { type: "overloaded_error", message: "late failure" } }] : []),
  ].map(sse).join("");
  return sse({ candidates: [{ content: { role: "model", parts: useTool ? [{ functionCall: { id: callId, name: "image_generation", args: input }, thoughtSignature: "preserved-signature" }] : [{ text: "done" }] }, ...(terminal ? { finishReason: "STOP" } : {}) }], usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 20 } })
    + (late ? sse({ error: { code: 500, message: "late failure" } }) : "");
}
const server = createServer(async (req, res) => {
  let raw = ""; for await (const chunk of req) raw += chunk;
  calls.push(JSON.parse(raw));
  if (calls.length > 1 && mode === "followup_error") { res.writeHead(429, { "Content-Type": "application/json" }); res.end(JSON.stringify({ error: { type: "rate_limit_error", code: 429, message: "fixture limit" } })); return; }
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  res.end(events(`call-${calls.length}`, calls.length === 1 || (mode === "repeated_tool" && calls.length === 2)));
});
beforeAll(async () => { server.listen(0, "127.0.0.1"); await once(server, "listening"); const address = server.address(); if (!address || typeof address === "string") throw Error("fixture address"); baseUrl = `http://127.0.0.1:${address.port}/v1`; });
afterAll(async () => { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); });
beforeEach(() => { vi.clearAllMocks(); calls = []; billing.reserve.mockResolvedValue({ id: "fixture" }); billing.settle.mockResolvedValue({ amount: "0.1" }); });

describe.each(protocols)("%s SDK tool execution over local HTTP", currentProtocol => {
  it.each(["complete", "missing", "late_error", "invalid_input", "invalid_output", "billing_failure", "repeated_tool", "followup_error", "tool_failure"])("enforces tool execution boundaries for %s", async currentMode => {
    protocol = currentProtocol; mode = currentMode;
    const args = { baseUrl, apiKey: "fixture-only", model: "fixture" };
    const adapter = protocol === "gemini" ? createGeminiLanguageModel(args) : protocol === "anthropic" ? createAnthropicLanguageModel(args) : protocol === "responses" ? createResponsesLanguageModel(args) : createOpenAICompatible({ name: "fixture", baseURL: baseUrl, apiKey: args.apiKey }).chatModel(args.model);
    if (mode === "billing_failure") billing.settle.mockRejectedValue(new Error("wallet unavailable"));
    const guard = createToolExecutionGuard();
    const effect = vi.fn(async () => {
      expect(billing.settle).toHaveBeenCalledWith(expect.anything(), true, expect.objectContaining({ inputTokens: 100, outputTokens: 20 }));
      if (mode === "tool_failure") throw Error("existing task outcome unknown");
      return { status: "success", mediaTaskId: "one-persisted-task", images: mode === "invalid_output" ? [] : [{ url: "/api/media/assets/fixture" }] };
    });
    const result = streamText({ model: billedLanguageModel(adapter, { userId: "fixture", provider: "fixture" }, "fixture"),
      messages: [{ role: "user", content: "fixture" }], maxRetries: 0, maxOutputTokens: 4096, stopWhen: isStepCount(4),
      tools: { image_generation: tool({ inputSchema: imageToolInputSchema, execute: (input, options) => guard.run("image_generation", imageToolInputSchema.parse(input), options.toolCallId, async () => imageToolOutputSchema.parse(await effect())) }) },
    });
    const emitted = [];
    try { for await (const part of result.stream) emitted.push(part); }
    catch (error) { if (!["missing", "late_error", "billing_failure"].includes(mode)) throw error; }
    const blocked = ["missing", "late_error", "invalid_input", "billing_failure"].includes(mode);
    expect(effect, JSON.stringify(emitted)).toHaveBeenCalledTimes(blocked ? 0 : 1);
    if (["missing", "late_error", "billing_failure"].includes(mode)) expect(calls).toHaveLength(1);
    if (mode === "followup_error") { expect(calls).toHaveLength(2); expect(emitted.some(part => part.type === "tool-result")).toBe(true); }
    if (mode === "repeated_tool") { expect(calls).toHaveLength(3); expect(emitted.filter(part => part.type === "tool-result")).toHaveLength(2); }
    if (mode === "complete" && protocol === "gemini") expect(JSON.stringify(calls[1])).toContain("preserved-signature");
    if (["invalid_input", "invalid_output", "tool_failure"].includes(mode)) expect(emitted.some(part => part.type === "tool-error")).toBe(true);
  });
});
