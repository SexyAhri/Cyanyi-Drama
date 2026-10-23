import { sdkTokenUsage } from "@/lib/billing/usage";
import type { StructuredMessage } from "./structured-output";
import { TextCompletionError } from "./completion-contract";
import type { createResponsesLanguageModel } from "./responses-model";
import type { buildStructuredResponseFormat } from "./openai-structured";

type TextModel = ReturnType<typeof createResponsesLanguageModel>;
type Params = Parameters<TextModel["doGenerate"]>[0];
export type SdkTextInput = {
  messages: StructuredMessage[];
  responseFormat?: ReturnType<typeof buildStructuredResponseFormat>;
  imageUrls?: string[]; temperature?: number; timeoutMs?: number; stream?: boolean;
  onTextDelta?: (delta: string) => void;
};

/** One transport attempt. Provider factories own endpoint-specific options. */
export async function requestSdkText(model: TextModel, input: SdkTextInput, options?: Pick<Params, "responseFormat" | "providerOptions">) {
  let addedImages = false;
  const prompt: Params["prompt"] = input.messages.map(message => {
    if (message.role === "system") return { role: "system", content: message.content };
    if (message.role === "assistant") return { role: "assistant", content: [{ type: "text", text: message.content }] };
    const images = !addedImages ? input.imageUrls ?? [] : [];
    addedImages = true;
    return { role: "user", content: [{ type: "text", text: message.content }, ...images.map(url => ({ type: "file" as const, mediaType: "image/*", data: { type: "url" as const, url: new URL(url) } }))] };
  });
  if (input.imageUrls?.length && !addedImages) throw new Error("TEXT_IMAGE_USER_MESSAGE_REQUIRED");
  const format = input.responseFormat;
  const params: Params = {
    prompt, temperature: input.temperature ?? 0.2,
    abortSignal: AbortSignal.timeout(input.timeoutMs ?? 120_000),
    ...(format ? { responseFormat: {
      type: "json", ...(format.type === "json_schema" ? { schema: format.json_schema.schema, name: format.json_schema.name } : {}),
    } as Params["responseFormat"] } : {}),
    ...options,
  };
  if (input.stream === false) {
    const result = await model.doGenerate(params);
    if (result.finishReason.unified === "other") throw new TextCompletionError("TEXT_STREAM_TERMINAL_MISSING");
    const text = result.content.filter(part => part.type === "text").map(part => part.text).join("");
    if (result.content.some(part => part.type === "tool-call")) throw new Error("Unexpected tool call in text-only request");
    if (result.content.some(part => part.type === "file" || part.type === "reasoning-file")) throw new TextCompletionError("TEXT_COMPLETION_INCOMPLETE");
    return { text, tokenUsage: sdkTokenUsage(result.usage), finishReason: result.finishReason.unified };
  }
  const result = await model.doStream(params);
  const reader = result.stream.getReader();
  let text = "", finishReason: string | undefined;
  let tokenUsage: ReturnType<typeof sdkTokenUsage> = null;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      if (part.value.type === "error") throw part.value.error;
      if (part.value.type === "file" || part.value.type === "reasoning-file") throw new TextCompletionError("TEXT_COMPLETION_INCOMPLETE");
      if (part.value.type === "tool-call" || part.value.type === "tool-input-start") throw new Error("Unexpected tool call in text-only request");
      if (part.value.type === "text-delta") { text += part.value.delta; input.onTextDelta?.(part.value.delta); }
      if (part.value.type === "finish") {
        if (finishReason) throw new TextCompletionError("TEXT_COMPLETION_INCOMPLETE");
        finishReason = part.value.finishReason.unified;
        tokenUsage = sdkTokenUsage(part.value.usage);
      }
    }
    if (!finishReason || finishReason === "other") throw new TextCompletionError("TEXT_STREAM_TERMINAL_MISSING");
    return { text, tokenUsage, finishReason };
  } catch (error) { await reader.cancel(error).catch(() => {}); throw error; }
  finally { reader.releaseLock(); }
}
