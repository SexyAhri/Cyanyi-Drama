import { classifyProviderFailure } from "@/lib/providers/failure-classification";
import { providerFailureSummary } from "@/lib/providers/provider-response";
import { TextCompletionError } from "@/lib/llm/completion-contract";
import { StructuredOutputError } from "@/lib/llm/structured-output";
import { ProviderEndpointError } from "./provider-policy";

export function taskOutputFailureCode(error: unknown) {
  if (error instanceof StructuredOutputError || error instanceof TextCompletionError) return error.code;
}

// BullMQ stores the thrown message and stack. Do not pass it raw SDK errors,
// response bodies, URLs, database diagnostics, or errors with a nested cause.
export function taskFailureMessage(error: unknown): string {
  const outputCode = taskOutputFailureCode(error);
  if (error instanceof StructuredOutputError && error.code === "STRUCTURED_SEMANTIC_INVALID") {
    for (const detail of error.details) {
      const duplicate = /^root: \[asset_name_duplicate\]/.test(detail);
      if (duplicate) return `${error.code}:[asset_name_duplicate]`;
      const count = /^(characters|locations|firstEpisode\.scenes): \[story_constraint_mismatch\] (characterCount|locationCount|sceneCount): expected (\d+), received (\d+)\./.exec(detail);
      if (count) return `${error.code}:[story_constraint_mismatch] ${count[2]}: expected ${count[3]}, received ${count[4]}.`;
    }
  }
  if (outputCode) return outputCode;
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  const endpointMessage = "渠道地址已变化或不符合安全要求，请管理员核对。";
  if (error instanceof ProviderEndpointError || message === endpointMessage) return endpointMessage;
  const timeout = message.match(/^MEDIA_PHASE_TIMEOUT:(queued|waiting_quota|connecting|request_sent|submitted|generating|downloading|saving)\b/);
  if (timeout) return "MEDIA_PHASE_TIMEOUT:" + timeout[1];
  if (/^(?:MEDIA|WORKFLOW|OPENAI_COMPAT|TEXT|STRUCTURED|BILLING|CHANNEL|MODEL|VOICE|VIDEO|AUDIO|IMAGE|LIP_SYNC|REFERENCE|AUTODL|BAILIAN)_[A-Z_]{2,80}(?::\d{1,5})?$/.test(message)) return message;
  const providerStatus = message.match(/(?:STRUCTURED_PROVIDER_FAILED:|HTTP[ _]|Provider request failed \()(\d{3})/i);
  const summary = providerFailureSummary(Number(providerStatus?.[1] ?? 0), message);
  if (classifyProviderFailure(message) || summary !== "Provider reported an error.") return summary;
  return "任务未完成，请检查配置、输入和任务状态。";
}
