import { createServer, type ServerResponse } from "node:http";
import { once } from "node:events";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { PROMPT_IDS, renderPrompt } from "@/lib/prompts";

const billing = vi.hoisted(() => ({ reserve: vi.fn(), settle: vi.fn() }));
vi.mock("@/lib/billing/model-charge", () => ({ reserveModelRequestCharge: billing.reserve, settleModelRequestCharge: billing.settle }));
import { requestOpenAiStructured } from "./openai-structured";
import { billedLanguageModel } from "@/lib/billing/language-model";

const usage = { prompt_tokens: 12, completion_tokens: 4, total_tokens: 16 };
const event = (value: unknown) => `data: ${JSON.stringify(value)}\r\n\r\n`;
const content = event({ choices: [{ index: 0, delta: { content: '{"value":11}' } }] });
const finish = (reason: string) => event({ choices: [{ index: 0, delta: {}, finish_reason: reason }] });
const measured = event({ choices: [], usage });
let reply: (res: ServerResponse) => void;
let requests: Array<{ model: string }> = [];
let baseUrl: string;
const server = createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  requests.push(JSON.parse(Buffer.concat(chunks).toString()));
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  reply(res);
});

beforeAll(async () => {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("fixture address unavailable");
  baseUrl = `http://127.0.0.1:${address.port}/v1`;
});
afterAll(async () => {
  const closed = new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  server.closeAllConnections();
  await closed;
});
beforeEach(() => {
  vi.clearAllMocks();
  requests = [];
  billing.reserve.mockResolvedValue({ id: "fixture-freeze" });
  billing.settle.mockResolvedValue({ id: "fixture-receipt" });
});

function request() {
  return requestOpenAiStructured({
    baseUrl, apiKeys: ["local-fixture-only"], model: "fixture-primary", schema: z.object({ value: z.number() }),
    prompt: renderPrompt({ id: PROMPT_IDS.STORY_CHARACTER_ANALYSIS, variables: { source_text: "source", character_library: "[]" } }),
    maxTransportAttempts: 3,
    fallbackProvider: { baseUrl, channelId: "fixture-fallback", apiKeys: ["fixture-only"], model: "fallback" },
  });
}

describe("text terminal contract over local HTTP (no external model or database)", () => {
  it("rejects normal EOF containing valid JSON and usage but no terminal", async () => {
    reply = res => res.end(content + measured);
    await expect(request()).rejects.toThrow("TEXT_STREAM_TERMINAL_MISSING");
    expect(requests).toHaveLength(1);
    expect(billing.settle).toHaveBeenCalledExactlyOnceWith(expect.anything(), false);
  });

  it("does not replay or fall back after a socket failure with received output", async () => {
    reply = res => {
      res.write(content);
      setTimeout(() => res.destroy(), 25);
    };
    await expect(request()).rejects.toThrow("STRUCTURED_PROVIDER_TRANSPORT");
    expect(requests.map(item => item.model)).toEqual(["fixture-primary"]);
    expect(billing.settle).toHaveBeenCalledExactlyOnceWith(expect.anything(), false);
  });

  it.each(["length", "content_filter"])("rejects %s as a task result while retaining measured charge", async reason => {
    reply = res => res.end(content + finish(reason) + measured + "data: [DONE]\r\n\r\n");
    await expect(request()).rejects.toThrow("TEXT_COMPLETION_INCOMPLETE");
    expect(requests).toHaveLength(1);
    expect(billing.settle).toHaveBeenCalledExactlyOnceWith(expect.anything(), true, { inputTokens: 12, outputTokens: 4, totalTokens: 16 });
  });

  it("accepts clean EOF after an explicit stop reason and measured usage", async () => {
    reply = res => res.end(content + finish("stop") + measured);
    expect((await request()).data).toEqual({ value: 11 });
    expect(billing.settle).toHaveBeenCalledExactlyOnceWith(expect.anything(), true, { inputTokens: 12, outputTokens: 4, totalTokens: 16 });
  });

  it("accepts DONE split across HTTP chunks and preserves usage", async () => {
    reply = res => {
      res.write(content + measured + "data: [DO");
      setTimeout(() => res.end("NE]\r\n\r\n"), 10);
    };
    const result = await request();
    expect(result.data).toEqual({ value: 11 });
    expect(result.trace.tokenUsage).toEqual({ inputTokens: 12, outputTokens: 4, totalTokens: 16 });
  });

  it("rejects malformed frames even if surrounding content is valid", async () => {
    reply = res => res.end(content + "data: {broken\r\n\r\n" + "data: [DONE]\r\n\r\n");
    await expect(request()).rejects.toThrow("STRUCTURED_PROVIDER_STREAM_INVALID");
    expect(requests).toHaveLength(1);
    expect(billing.settle).toHaveBeenCalledExactlyOnceWith(expect.anything(), false);
  });

  it.each([false, true])("guards the installed SDK adapter, valid terminal=%s", async valid => {
    reply = res => res.end(content + (valid ? finish("stop") : "") + measured + (valid ? "data: [DONE]\r\n\r\n" : ""));
    const provider = createOpenAICompatible({ name: "fixture", baseURL: baseUrl, apiKey: "fixture-only" });
    const model = billedLanguageModel(provider.chatModel("fixture-sdk"), { userId: "fixture-user", provider: "fixture" }, "fixture-sdk");
    const result = await model.doStream({ prompt: [{ role: "user", content: [{ type: "text", text: "hello" }] }] });
    const consume = async () => {
      const reader = result.stream.getReader();
      while (!(await reader.read()).done) { /* exercise real SDK decoding and billing middleware */ }
    };
    if (valid) await consume();
    else await expect(consume()).rejects.toThrow("TEXT_STREAM_TERMINAL_MISSING");
    expect(requests).toHaveLength(1);
    expect(billing.settle).toHaveBeenCalledTimes(1);
    expect(billing.settle.mock.calls[0][1]).toBe(valid);
  });
});
