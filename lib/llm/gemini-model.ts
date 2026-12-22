import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { wrapLanguageModel } from "ai";
import { providerFetch } from "@/lib/providers/http";
import { TextCompletionError } from "./completion-contract";
import { prepareGeminiImages } from "./gemini-images";

type Model = ReturnType<ReturnType<typeof createGoogleGenerativeAI>["languageModel"]>;
type Usage = Awaited<ReturnType<Model["doGenerate"]>>["usage"];
const count = (value: unknown) => typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined;

/** The SDK supplies zero for missing fields; unknown measurements must stay unknown. */
function measuredUsage(usage: Usage): Usage {
  const raw = usage.raw as Record<string, unknown> | undefined;
  const input = count(raw?.promptTokenCount), text = count(raw?.candidatesTokenCount);
  const reasoning = raw?.thoughtsTokenCount == null ? 0 : count(raw.thoughtsTokenCount);
  const cached = raw?.cachedContentTokenCount == null ? 0 : count(raw.cachedContentTokenCount);
  const valid = input !== undefined && text !== undefined && reasoning !== undefined && cached !== undefined && cached <= input;
  return { ...usage,
    inputTokens: { total: valid ? input : undefined, noCache: valid ? input - cached : undefined, cacheRead: valid ? cached : undefined, cacheWrite: undefined },
    outputTokens: { total: valid ? text + reasoning : undefined, text: valid ? text : undefined, reasoning: valid ? reasoning : undefined },
  };
}

// A successful candidate followed by an error must not be swallowed by the SDK's
// permissive chunk schema. Usage-only trailing events remain valid.
const geminiFetch = (baseUrl: string): typeof fetch => async (url, init) => {
  const response = await providerFetch(baseUrl)(url, init);
  if (!response.ok || !response.body || !response.headers.get("content-type")?.includes("text/event-stream")) return response;
  const decoder = new TextDecoder();
  let buffer = "", terminal = false;
  const inspect = (frame: string) => {
    const data = frame.split(/\r?\n/).filter(line => line.startsWith("data:")).map(line => line.slice(5).trimStart()).join("\n");
    if (!data) return;
    let event;
    try { event = JSON.parse(data); } catch { throw new TextCompletionError("TEXT_COMPLETION_INCOMPLETE"); }
    if (!event || typeof event !== "object" || event.error || event.promptFeedback?.blockReason) throw new TextCompletionError("TEXT_COMPLETION_INCOMPLETE");
    if (event.candidates?.length > 1) throw new TextCompletionError("TEXT_COMPLETION_INCOMPLETE");
    const candidate = event.candidates?.[0];
    if (terminal && (candidate?.finishReason || candidate?.content?.parts?.length)) throw new TextCompletionError("TEXT_COMPLETION_INCOMPLETE");
    if (candidate?.finishReason) terminal = true;
  };
  const append = (text: string) => { buffer += text; const frames = buffer.split(/\r?\n\r?\n/); buffer = frames.pop() ?? ""; frames.forEach(inspect); };
  return new Response(response.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) { append(decoder.decode(chunk, { stream: true })); controller.enqueue(chunk); },
    flush() { append(decoder.decode()); if (buffer.trim()) inspect(buffer); if (!terminal) throw new TextCompletionError("TEXT_STREAM_TERMINAL_MISSING"); },
  })), { status: response.status, statusText: response.statusText, headers: response.headers });
};

export function createGeminiLanguageModel(input: { apiKey: string; baseUrl: string; model: string }) {
  const baseUrl = input.baseUrl.replace(/\/+$/, "") || "https://generativelanguage.googleapis.com/v1beta";
  return wrapLanguageModel({
    model: createGoogleGenerativeAI({ apiKey: input.apiKey, baseURL: /\/v1(?:beta)?$/i.test(baseUrl) ? baseUrl : `${baseUrl}/v1beta`, name: "agent-ui-google", fetch: geminiFetch(baseUrl) }).languageModel(input.model),
    middleware: {
      specificationVersion: "v4",
      transformParams: async ({ params }) => prepareGeminiImages(params),
      async wrapGenerate({ doGenerate }) {
        const result = await doGenerate();
        const body = result.response?.body as { candidates?: unknown[] } | undefined;
        if (body?.candidates?.length !== 1) throw new TextCompletionError("TEXT_COMPLETION_INCOMPLETE");
        if (result.finishReason.unified === "other") throw new TextCompletionError("TEXT_STREAM_TERMINAL_MISSING");
        return { ...result, usage: measuredUsage(result.usage) };
      },
      async wrapStream({ doStream }) {
        const result = await doStream();
        return { ...result, stream: result.stream.pipeThrough(new TransformStream({
          transform(part, controller) { controller.enqueue(part.type === "finish" ? { ...part, usage: measuredUsage(part.usage) } : part); },
        })) };
      },
    },
  });
}
