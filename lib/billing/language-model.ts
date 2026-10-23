import { wrapLanguageModel, type LanguageModel, type LanguageModelMiddleware } from "ai";
import type { ModelBillingIdentity } from "./context";
import { reserveModelRequestCharge, settleModelRequestCharge } from "./model-charge";
import { inputCharacterCount, sdkTokenUsage } from "./usage";
import { assertTextCompletion, TextCompletionError } from "@/lib/llm/completion-contract";

type GenerateParams = Parameters<NonNullable<LanguageModelMiddleware["wrapGenerate"]>>[0]["params"];

/** Count textual request content, including tool definitions/results, excluding binary attachments. */
export function languageModelInputCharacters(params: Pick<GenerateParams, "prompt" | "tools">): number {
  const text = (value: unknown): number => {
    if (typeof value === "string") return inputCharacterCount(value);
    if (Array.isArray(value)) return value.reduce((sum, part) => sum + text(part), 0);
    if (!value || typeof value !== "object") return 0;
    const part = value as Record<string, unknown>;
    if (part.type === "image" || part.type === "file") return 0;
    return Object.entries(part).reduce((sum, [key, item]) =>
      sum + (["type", "role", "providerOptions"].includes(key) ? 0 : text(item)), 0);
  };
  return text(params.prompt) + text(params.tools);
}

export function billedLanguageModel(model: Exclude<LanguageModel, string>, identity: ModelBillingIdentity, modelId: string) {
  const reserve = (params: GenerateParams) => reserveModelRequestCharge({
    identity, model: modelId, capability: "text", action: "chat_completion",
    usage: { requests: 1, inputCharacters: languageModelInputCharacters(params) },
    estimatedOutputTokens: params.maxOutputTokens,
  });
  return wrapLanguageModel({ model, middleware: {
    specificationVersion: "v4",
    async wrapGenerate({ doGenerate, params }) {
      const charge = await reserve(params);
      let result;
      try { result = await doGenerate(); }
      catch (error) { await settleModelRequestCharge(charge, false); throw error; }
      if (result.finishReason.unified === "other") {
        await settleModelRequestCharge(charge, false);
        throw new TextCompletionError("TEXT_STREAM_TERMINAL_MISSING");
      }
      await settleModelRequestCharge(charge, result.finishReason.unified !== "error", sdkTokenUsage(result.usage));
      assertTextCompletion(result.finishReason.unified, true);
      return result;
    },
    async wrapStream({ doStream, params }) {
      const charge = await reserve(params);
      let result;
      try { result = await doStream(); }
      catch (error) { await settleModelRequestCharge(charge, false); throw error; }
      const reader = result.stream.getReader();
      let settlement: ReturnType<typeof settleModelRequestCharge> | undefined;
      const settle = (success: boolean, usage?: unknown) => settlement ??= success ? settleModelRequestCharge(charge, true, sdkTokenUsage(usage)) : settleModelRequestCharge(charge, false);
      let failed = false;
      type Part = Awaited<ReturnType<typeof reader.read>> extends { value?: infer T } ? T : never;
      let terminal: Extract<Part, { type: "finish" }> | undefined;
      const pendingTools: Part[] = [];
      const toolIds = new Set<string>();
      const inputIds = new Set<string>();
      let toolBytes = 0;
      const abort = () => { void settle(false).catch(error => console.error("Stream billing release failed", error)); };
      params.abortSignal?.addEventListener("abort", abort, { once: true });
      if (params.abortSignal?.aborted) abort();
      const cleanup = () => params.abortSignal?.removeEventListener("abort", abort);
      return { ...result, stream: new ReadableStream({
        async pull(controller) {
          try {
            while (true) {
              params.abortSignal?.throwIfAborted();
              const next = await reader.read();
              if (next.done) {
                if (!terminal && !failed) throw new TextCompletionError("TEXT_STREAM_TERMINAL_MISSING");
                if (failed) { await settle(false); cleanup(); controller.close(); return; }
                if (terminal!.finishReason.unified === "other") throw new TextCompletionError("TEXT_STREAM_TERMINAL_MISSING");
                if ([...inputIds].some(id => !toolIds.has(id))) throw new TextCompletionError("TEXT_COMPLETION_INCOMPLETE");
                await settle(terminal!.finishReason.unified !== "error", terminal!.usage);
                params.abortSignal?.throwIfAborted();
                assertTextCompletion(terminal!.finishReason.unified, true);
                // SDK tool execution starts as soon as tool-call is emitted. Hold
                // it until EOF, terminal validation and actual billing all pass.
                for (const part of pendingTools) controller.enqueue(part);
                controller.enqueue(terminal!);
                cleanup(); controller.close(); return;
              }
              const part = next.value;
              if (part.type === "error") { failed = true; pendingTools.length = 0; await settle(false); }
              else if (terminal) throw new TextCompletionError("TEXT_COMPLETION_INCOMPLETE");
              if (part.type === "finish") { terminal = part; continue; }
              if (part.type.startsWith("tool-")) {
                toolBytes += Buffer.byteLength(JSON.stringify(part), "utf8");
                if (toolBytes > 2 * 1024 * 1024 || pendingTools.length >= 10_000) throw new Error("TOOL_CALL_BUFFER_EXCEEDED");
                if (part.type === "tool-input-start") {
                  if (!part.id || inputIds.has(part.id)) throw new Error("TOOL_CALL_ID_INVALID");
                  inputIds.add(part.id);
                }
                if (part.type === "tool-call") {
                  if (!part.toolCallId || toolIds.has(part.toolCallId) || toolIds.size >= 32) throw new Error("TOOL_CALL_ID_INVALID");
                  toolIds.add(part.toolCallId);
                }
                pendingTools.push(part); continue;
              }
              controller.enqueue(part); return;
            }
          } catch (error) {
            // A failed settlement remains recoverable in the ledger; still terminate the stream.
            try { await settle(false); } catch { /* Keep the original provider/billing error. */ }
            try { await reader.cancel(error); } catch { /* Preserve the first error. */ }
            cleanup(); controller.error(error);
          }
        },
        async cancel(reason) {
          cleanup();
          try { await reader.cancel(reason); } finally { await settle(false); }
        },
      }) };
    },
  } });
}
