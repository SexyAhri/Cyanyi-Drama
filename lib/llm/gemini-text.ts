import { TextCompletionError } from "./completion-contract";
import { requestSdkText, type SdkTextInput } from "./sdk-text";
import { createGeminiLanguageModel } from "./gemini-model";

export class GeminiRequestError extends Error {
  constructor(error: unknown) {
    const status = error && typeof error === "object" && "statusCode" in error ? error.statusCode : undefined;
    const detail = error instanceof TextCompletionError || (error instanceof Error && /^GEMINI_IMAGE/.test(error.message)) ? error.message : "Gemini 请求未完成，请检查渠道状态或请求日志。";
    super(`GEMINI_REQUEST_FAILED${typeof status === "number" ? `:${status}` : ""}: ${detail}`);
    this.name = "GeminiRequestError";
    this.cause = error;
  }
}

export async function requestGeminiText(input: SdkTextInput & { baseUrl: string; apiKey: string; model: string }) {
  try { return await requestSdkText(createGeminiLanguageModel(input), input); }
  catch (error) { throw new GeminiRequestError(error); }
}
