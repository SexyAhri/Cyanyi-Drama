import { createAnthropic } from "@ai-sdk/anthropic";
import { providerFetch } from "@/lib/providers/http";
import { TextCompletionError } from "./completion-contract";
import { requestSdkText, type SdkTextInput } from "./sdk-text";

export class AnthropicRequestError extends Error {
  constructor(error: unknown) {
    const status = error && typeof error === "object" && "statusCode" in error ? error.statusCode : undefined;
    super(`ANTHROPIC_REQUEST_FAILED${typeof status === "number" ? `:${status}` : ""}: ${error instanceof TextCompletionError ? error.message : "Anthropic 请求未完成，请检查渠道状态或请求日志。"}`);
    this.name = "AnthropicRequestError";
    this.cause = error;
  }
}

/** Identical endpoint/authentication for chat and production. No automatic retries. */
export function createAnthropicLanguageModel(input: { apiKey: string; baseUrl: string; model: string }) {
  const baseUrl = input.baseUrl.replace(/\/+$/, "") || "https://api.anthropic.com/v1";
  return createAnthropic({ apiKey: input.apiKey, baseURL: /\/v1$/i.test(baseUrl) ? baseUrl : `${baseUrl}/v1`, name: "agent-ui-anthropic", fetch: providerFetch(baseUrl) }).messages(input.model);
}

export async function requestAnthropicText(input: SdkTextInput & { baseUrl: string; apiKey: string; model: string }) {
  try {
    const format = input.responseFormat;
    // Anthropic has no schema-free JSON mode. A forced data-only tool supplies
    // an object contract; it is converted to text by the SDK, never executed.
    // Explicit json_schema instead requires the native output format endpoint.
    return await requestSdkText(createAnthropicLanguageModel(input), input, format ? {
      responseFormat: { type: "json", schema: format.type === "json_schema" ? format.json_schema.schema : { type: "object", additionalProperties: true } },
      providerOptions: { anthropic: { structuredOutputMode: format.type === "json_schema" ? "outputFormat" : "jsonTool" } },
    } : undefined);
  } catch (error) { throw new AnthropicRequestError(error); }
}
