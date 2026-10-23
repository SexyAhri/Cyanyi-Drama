import { TextCompletionError } from "./completion-contract";
import { createResponsesLanguageModel } from "./responses-model";
import { requestSdkText, type SdkTextInput } from "./sdk-text";

/** Native SDK transport is called once; no implicit retry or Chat endpoint fallback. */
export class ResponsesRequestError extends Error {
  constructor(error: unknown) {
    const status = error && typeof error === "object" && "statusCode" in error ? error.statusCode : undefined;
    super(`RESPONSES_REQUEST_FAILED${typeof status === "number" ? `:${status}` : ""}: ${error instanceof TextCompletionError ? error.message : "Responses 请求未完成，请检查渠道状态或请求日志。"}`);
    this.name = "ResponsesRequestError";
    this.cause = error;
  }
}


export async function requestResponsesText(input: SdkTextInput & { baseUrl: string; apiKey: string; model: string }) {
  try { return await requestSdkText(createResponsesLanguageModel(input), input); }
  catch (error) { throw new ResponsesRequestError(error); }
}
