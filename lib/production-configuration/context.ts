import { AsyncLocalStorage } from "node:async_hooks";
import type { ProductionConfigurationSnapshot } from "./contract";
import { structuredRequestOptions, type RuntimeSettings } from "@/lib/settings/runtime-contract";

/** Capture only the account's text options, never provider credentials or media defaults. */
export function captureTextOptions(
  snapshot: ProductionConfigurationSnapshot,
  options: Pick<ReturnType<typeof structuredRequestOptions>, "timeoutMs" | "stream">,
): ProductionConfigurationSnapshot {
  return {
    ...snapshot,
    workflow: {
      ...snapshot.workflow,
      requestTimeoutSeconds: options.timeoutMs / 1_000,
      structuredOutputStreaming: options.stream,
    },
  };
}

export function captureWorkflowSettings(
  snapshot: ProductionConfigurationSnapshot,
  settings: RuntimeSettings,
  workflowType?: string,
) {
  const captured = captureTextOptions(snapshot, structuredRequestOptions(settings));
  captured.workflow.screenplayClipMaxChars = settings.screenplayClipMaxChars;
  if (workflowType === "story-package-generation") {
    captured.workflow.concurrency = settings.workflowConcurrency;
  }
  return captured;
}

const context = new AsyncLocalStorage<{
  userId: string;
  snapshot: ProductionConfigurationSnapshot;
}>();
export const currentProductionConfiguration = () => context.getStore();
export function withProductionConfiguration<T>(
  userId: string,
  snapshot: ProductionConfigurationSnapshot,
  run: () => T,
): T {
  return context.run({ userId, snapshot }, run);
}
