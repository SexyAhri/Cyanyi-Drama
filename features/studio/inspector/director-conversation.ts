import type { AgentMessage } from "@/lib/agent/types";
import { studioProductionOptionsSchema, type StudioProductionOptions } from "@/lib/studio/production-input";

export function storedProductionOptions(value: unknown) {
  const result = studioProductionOptionsSchema.safeParse(value);
  return result.success && Object.keys(result.data).length > 0 ? result.data : undefined;
}

/** Store conversation text and validated production choices only. Tool calls and approvals stay in memory. */
export function directorHistory(value: unknown): AgentMessage[] {
  if (!Array.isArray(value)) return [];
  return value.filter(item => item && typeof item.id === "string" &&
    (item.role === "user" || item.role === "assistant") && typeof item.content === "string")
    .slice(-100)
    .map(item => {
      const productionOptions = storedProductionOptions(item.metadata?.productionOptions);
      return {
        id: item.id,
        role: item.role,
        content: item.content.slice(0, 16_000),
        ...(productionOptions ? { metadata: { productionOptions } } : {}),
      };
    });
}

/** A change of attached setup starts a fresh brief without deleting prior discussion. */
export function directorConversation(
  messages: AgentMessage[], options: StudioProductionOptions, includeHistory: boolean,
) {
  if (!includeHistory) return [];
  const setup = JSON.stringify(storedProductionOptions(options)?.storySetup ?? null);
  const recent = messages.filter(message => message.role !== "tool").slice(-12);
  const boundary = recent.findLastIndex(message => message.role === "user" &&
    JSON.stringify(storedProductionOptions(message.metadata?.productionOptions)?.storySetup ?? null) !== setup);
  const start = boundary === -1 ? 0 : recent.findIndex((message, index) => index > boundary && message.role === "user");
  if (start < 0) return [];
  return recent.slice(start).flatMap(message => message.role === "tool" ? [] : [{
    role: message.role, content: message.content.slice(0, 4000),
  }]);
}

export function appendDirectorSuggestion(current: string, prompt: string) {
  if (current.trimEnd().endsWith(prompt)) return current;
  return current.trim() ? current + (current.endsWith("\n") ? "" : "\n") + prompt : prompt;
}
