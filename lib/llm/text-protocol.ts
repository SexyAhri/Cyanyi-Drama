export const PRODUCTION_TEXT_PROTOCOLS = ["openai-compatible", "openai-responses", "anthropic", "google-gemini", "volcengine-ark"] as const;
export type ProductionTextProtocol = typeof PRODUCTION_TEXT_PROTOCOLS[number];

export function isProductionTextProtocol(value: unknown): value is ProductionTextProtocol {
  return typeof value === "string" && (PRODUCTION_TEXT_PROTOCOLS as readonly string[]).includes(value);
}

export function usesSingleAttemptTextProtocol(value: unknown) {
  return value === "openai-responses" || value === "anthropic" || value === "google-gemini";
}
