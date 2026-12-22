import type { RenderedPrompt } from "@/lib/prompts";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/server/prisma";
import { currentProductionConfiguration } from "./context";
import { applyConfiguredAgentPrompt, getConfiguredAgentForPrompt } from "./agents";
import { billingRates } from "@/lib/model-catalog/resolver";
import type { ModelBillingIdentity } from "@/lib/billing/context";
import { currentModelBilling } from "@/lib/billing/context";

export type ProductionFallbackProvider = {
  billing?: ModelBillingIdentity;
  channelId: string;
  baseUrl: string;
  apiKeys: string[];
  model: string;
  provider?: string;
  protocol?: string;
  structuredOutputMode?: "text" | "json_object" | "json_schema";
  supportsReferenceImages?: boolean;
  priceCompatibility?: "same" | "different" | "unknown";
  priceBlock?: "higher" | "uncomparable";
};

/** Resolve authorized credentials server-side; configuration never stores secrets. */
export async function configureProductionRequest<
  T extends {
    prompt: RenderedPrompt;
    billing?: ModelBillingIdentity;
    model: string;
    channelId?: string;
    provider?: string;
    protocol?: string;
    baseUrl: string;
    apiKeys: string[];
    temperature?: number;
    fallbackProvider?: ProductionFallbackProvider;
    timeoutMs?: number;
    stream?: boolean;
    maxTransportAttempts?: number;
    maxCorrectionAttempts?: number;
    structuredOutputMode?: "text" | "json_object" | "json_schema";
    imageUrls?: string[];
    requireVisionModel?: boolean;
  },
>(input: T): Promise<T> {
  const context = currentProductionConfiguration();
  if (!context) {
    await assertVisionInputs(input);
    return input;
  }
  const { snapshot, userId } = context;
  const agent = getConfiguredAgentForPrompt(input.prompt, snapshot);
  const configured = {
    ...input,
    prompt: applyConfiguredAgentPrompt(input.prompt, snapshot),
    temperature: agent?.temperature ?? input.temperature,
    timeoutMs: snapshot.workflow.requestTimeoutSeconds * 1000,
    stream: snapshot.workflow.structuredOutputStreaming ?? input.stream,
    maxTransportAttempts: snapshot.workflow.transportAttempts,
    maxCorrectionAttempts:
      agent?.maxCorrections ?? snapshot.workflow.maxCorrections,
  };
  let primaryProviderKey = input.provider;
  if (agent?.channelId && agent.model) {
    const { resolveEpisodeTextProvider } =
      await import("@/lib/episodes/provider");
    const provider = await resolveEpisodeTextProvider({
      userId,
      channelId: agent.channelId,
      model: agent.model,
    });
    Object.assign(configured, {
      billing: provider.billing,
      baseUrl: provider.baseUrl,
      apiKeys: provider.apiKeys,
      model: provider.model,
      channelId: agent.channelId,
      provider: provider.provider,
      protocol: provider.protocol,
      structuredOutputMode: provider.structuredOutputMode,
    });
    primaryProviderKey = provider.provider;
  }
  if (agent?.fallbackChannelId && agent.fallbackModel) {
    const { resolveEpisodeTextProvider } =
      await import("@/lib/episodes/provider");
    const fallbackProvider = await resolveEpisodeTextProvider({
      userId,
      channelId: agent.fallbackChannelId,
      model: agent.fallbackModel,
    });
    const prices = await compareConfiguredModelPrices({
      userId, primaryChannelId: configured.channelId, fallbackChannelId: agent.fallbackChannelId,
      primaryProvider: primaryProviderKey,
      primaryModel: configured.model,
      fallbackProvider: fallbackProvider.provider,
      fallbackModel: fallbackProvider.model,
      primarySnapshot: configured.billing?.billingSnapshots,
      fallbackSnapshot: fallbackProvider.billing?.billingSnapshots,
    });
    Object.assign(configured, {
      fallbackProvider: {
        ...fallbackProvider,
        channelId: agent.fallbackChannelId,
        ...prices,
      },
    });
  }
  await assertVisionInputs(configured);
  return configured;
}

// Check after Agent overrides: checking only the model selected in the dialog is insufficient.
async function assertVisionInputs(input: { imageUrls?: string[]; requireVisionModel?: boolean; channelId?: string; model: string }) {
  if (!input.requireVisionModel || !input.imageUrls?.length) return;
  const frozen = currentModelBilling()?.billingSnapshots;
  let capabilitiesJson: string | undefined;
  if (frozen) {
    const { resolveBillingModel, billingSnapshotExecution } = await import("@/lib/model-catalog/resolver");
    capabilitiesJson = billingSnapshotExecution(await resolveBillingModel({ channelId: input.channelId, model: input.model, capability: "text", snapshots: frozen, allowMissing: true })).capabilitiesJson;
  }
  const model = !frozen && input.channelId ? await prisma.providerModel.findFirst({
    where: { channelId: input.channelId, modelId: input.model, selected: true },
    select: { capabilitiesJson: true },
  }) : null;
  let capabilities: unknown;
  try { capabilities = JSON.parse(capabilitiesJson ?? model?.capabilitiesJson ?? "{}"); } catch { capabilities = null; }
  if (!capabilities || typeof capabilities !== "object" || !("supportsReferenceImages" in capabilities) || capabilities.supportsReferenceImages !== true)
    throw new Error("VISION_MODEL_REQUIRED: 实际执行模型不支持图片输入，请在全局 Agent 设置或模型选择中配置支持视觉的模型");
  if ("maxReferenceImages" in capabilities && typeof capabilities.maxReferenceImages === "number" &&
    capabilities.maxReferenceImages > 0 && input.imageUrls.length > capabilities.maxReferenceImages)
    throw new Error("VISION_IMAGE_LIMIT: 实际执行模型可接受的图片数不足，请更换视觉模型；不会丢弃采样帧或参考图");
}

async function compareConfiguredModelPrices(input: {
  userId: string;
  primaryChannelId?: string;
  fallbackChannelId?: string;
  primaryProvider?: string;
  primaryModel: string;
  fallbackProvider?: string;
  fallbackModel: string;
  primarySnapshot?: ModelBillingIdentity["billingSnapshots"];
  fallbackSnapshot?: ModelBillingIdentity["billingSnapshots"];
}): Promise<Pick<ProductionFallbackProvider, "priceCompatibility" | "priceBlock">> {
  const unknown = { priceCompatibility: "unknown", priceBlock: "uncomparable" } as const;
  if (!input.primaryProvider || !input.fallbackProvider) return unknown;
  const [primary, fallback] = await Promise.all([
    billingRates({ userId: input.userId, channelId: input.primaryChannelId, provider: input.primaryProvider, model: input.primaryModel, capability: "text", snapshots: input.primarySnapshot }),
    billingRates({ userId: input.userId, channelId: input.fallbackChannelId, provider: input.fallbackProvider, model: input.fallbackModel, capability: "text", snapshots: input.fallbackSnapshot }),
  ]);
  if (!primary.length || !fallback.length) return unknown;
  const comparable = (prices: typeof primary) => {
    const rates = new Map(prices.map(price => [price.unit, new Prisma.Decimal(price.unitPrice.toString())]));
    // Settlement bills cache writes as ordinary input when no separate rate was configured.
    const ordinary = rates.get("1m_input_tokens");
    if (ordinary && !rates.has("1m_cache_write_tokens")) rates.set("1m_cache_write_tokens", ordinary);
    return rates;
  };
  const primaryRates = comparable(primary);
  const fallbackRates = comparable(fallback);
  if (primaryRates.size !== fallbackRates.size) return unknown;
  let different = false;
  for (const [unit, price] of primaryRates) {
    const alternate = fallbackRates.get(unit);
    if (!alternate) return unknown;
    if (alternate.gt(price)) return { priceCompatibility: "different", priceBlock: "higher" };
    if (!alternate.eq(price)) different = true;
  }
  return { priceCompatibility: different ? "different" : "same" };
}
