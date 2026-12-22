import { createOpenAI } from "@ai-sdk/openai";
import { providerFetch } from "@/lib/providers/http";
import { wrapLanguageModel } from "ai";
import { TextCompletionError } from "./completion-contract";

// The SDK normalizes finish reasons; retain a transport-level check so an
// incomplete event with no reason cannot be normalized into a successful stop.
const responsesFetch = (baseUrl: string): typeof fetch => async (url, init) => {
  const response = await providerFetch(baseUrl)(url, init);
  if (!response.ok || !response.body || !response.headers.get("content-type")?.includes("text/event-stream")) return response;
  const decoder = new TextDecoder();
  let buffer = "", terminal = false;
  const inspect = (frame: string) => {
    const data = frame.split(/\r?\n/).filter(line => line.startsWith("data:")).map(line => line.slice(5).trimStart()).join("\n");
    if (!data || data === "[DONE]") return;
    let event;
    try { event = JSON.parse(data); } catch { throw new TextCompletionError("TEXT_COMPLETION_INCOMPLETE"); }
    if (event.type === "response.completed" || event.type === "response.incomplete") {
      if (terminal || (event.type === "response.incomplete" && !event.response?.incomplete_details?.reason)
        || (event.type === "response.completed" && event.response?.status && event.response.status !== "completed"))
        throw new TextCompletionError("TEXT_COMPLETION_INCOMPLETE");
      terminal = true;
    }
    if (event.type === "response.failed" || event.type === "error") terminal = true;
  };
  const append = (text: string) => {
    buffer += text;
    const frames = buffer.split(/\r?\n\r?\n/);
    buffer = frames.pop() ?? "";
    frames.forEach(inspect);
  };
  return new Response(response.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) { append(decoder.decode(chunk, { stream: true })); controller.enqueue(chunk); },
    flush() { append(decoder.decode()); if (buffer.trim()) inspect(buffer); if (!terminal) throw new TextCompletionError("TEXT_STREAM_TERMINAL_MISSING"); },
  })), { status: response.status, statusText: response.statusText, headers: response.headers });
};

/** Explicit Responses endpoint, with application-owned conversation history. */
export function createResponsesLanguageModel(input: { apiKey: string; baseUrl: string; model: string }) {
  return wrapLanguageModel({
    model: createOpenAI({ apiKey: input.apiKey, baseURL: input.baseUrl.replace(/\/+$/, ""), fetch: responsesFetch(input.baseUrl) }).responses(input.model),
    middleware: {
      specificationVersion: "v4",
      transformParams: async ({ params }) => ({ ...params, providerOptions: {
        ...params.providerOptions, openai: { ...params.providerOptions?.openai, store: false },
      } }),
      async wrapGenerate({ doGenerate }) {
        const result = await doGenerate();
        const body = result.response?.body as { status?: unknown } | undefined;
        if (body?.status !== "completed" && body?.status !== "incomplete")
          throw new TextCompletionError("TEXT_STREAM_TERMINAL_MISSING");
        if (body.status === "incomplete" && result.finishReason.unified === "stop")
          throw new TextCompletionError("TEXT_COMPLETION_INCOMPLETE");
        return result;
      },
    },
  });
}
