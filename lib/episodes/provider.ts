import { isProductionTextProtocol } from "@/lib/llm/text-protocol";
import { supportsStoredStructuredOutputs } from "@/lib/agent/provider-types";
import { accessibleChannelWhere } from "@/lib/server/channel-access";
import { decryptSecret } from "@/lib/server/crypto";
import { prisma } from "@/lib/server/prisma";
import { structuredRequestOptions } from "@/lib/settings/runtime-contract";
import { loadUserRuntimeSettings } from "@/lib/settings/runtime-store";

import { EpisodeSplitError } from "./errors";
import { billingSnapshotExecution, resolveBillingModel } from "@/lib/model-catalog/resolver";
import { currentModelBilling } from "@/lib/billing/context";
import { boundProviderBaseUrl } from "@/lib/server/provider-policy";

export async function resolveEpisodeTextProvider(input: {
  userId: string;
  projectId?: string;
  episodeId?: string;
  channelId?: string;
  model: string;
}) {
  const frozenContext = currentModelBilling();
  const billingSnapshot = await resolveBillingModel({ userId: input.userId, channelId: input.channelId,
    model: input.model, capability: "text", allowMissing: true });
  const effectiveChannelId = billingSnapshot.channelId ?? input.channelId;
  const execution = billingSnapshotExecution(billingSnapshot);
  const channel = await prisma.channel.findFirst({
    where: accessibleChannelWhere(input.userId, effectiveChannelId),
  });
  if (!channel) throw new EpisodeSplitError("分析渠道不存在", 404);
  if (
    !isProductionTextProtocol(billingSnapshot.protocol ?? channel.protocol)
  )
    throw new EpisodeSplitError("文本处理需要 OpenAI Chat/Responses、Anthropic、Gemini 或火山方舟渠道");
  const configuredModel = await prisma.providerModel.findFirst({
    where: {
      channelId: effectiveChannelId,
      modelId: billingSnapshot.upstreamModel,
      selected: true,
    },
  });
  if (!configuredModel && !frozenContext?.billingSnapshots) throw new EpisodeSplitError("分析模型未配置");
  const capabilitiesJson = execution.capabilitiesJson ?? configuredModel?.capabilitiesJson ?? "{}";
  const apiKeys = parseApiKeys(channel.encryptedApiKeys);
  if (!apiKeys.length) throw new EpisodeSplitError("分析渠道缺少 API Key");
  const runtimeSettings = await loadUserRuntimeSettings(input.userId);
  return {
    billing: { userId: input.userId, projectId: input.projectId, episodeId: input.episodeId,
      billingSnapshots: frozenContext?.billingSnapshots ?? { schemaVersion: 1 as const, models: [billingSnapshot] } },
    channelId: effectiveChannelId,
    protocol: billingSnapshot.protocol ?? channel.protocol,
    baseUrl: boundProviderBaseUrl(channel.baseUrl, execution.baseUrl),
    apiKeys,
    model: billingSnapshot.upstreamModel,
    provider: billingSnapshot.provider,
    supportsReferenceImages: storedReferenceImageCapability(capabilitiesJson),
    ...structuredRequestOptions(runtimeSettings),
    structuredOutputMode: supportsStoredStructuredOutputs(
      capabilitiesJson,
    )
      ? ("json_schema" as const)
      : ("json_object" as const),
  };
}

function storedReferenceImageCapability(value: string) {
  try {
    const capabilities: unknown = JSON.parse(value);
    if (!capabilities || typeof capabilities !== "object" || Array.isArray(capabilities)) return false;
    return (capabilities as { supportsReferenceImages?: unknown }).supportsReferenceImages === true;
  } catch {
    return false;
  }
}

function parseApiKeys(value: string) {
  try {
    const parsed: unknown = JSON.parse(decryptSecret(value));
    return Array.isArray(parsed)
      ? parsed.flatMap((item) =>
          typeof item === "string" && item.trim() ? [item.trim()] : [],
        )
      : [];
  } catch {
    return [];
  }
}
