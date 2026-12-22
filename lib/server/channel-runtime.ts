import { accessibleChannelWhere } from "./channel-access";
import { decryptSecret } from "./crypto";
import { prisma } from "./prisma";
import { boundProviderBaseUrl } from "./provider-policy";
import { billingSnapshotExecution, resolveBillingModel } from "@/lib/model-catalog/resolver";

export async function resolveChannelRuntime(
  userId: string,
  channelId: string,
  model?: string,
  capability = "text",
) {
  const billingSnapshot = model ? await resolveBillingModel({ userId, channelId, model, capability, allowMissing: true }) : undefined;
  const execution = billingSnapshot ? billingSnapshotExecution(billingSnapshot) : undefined;
  const effectiveChannelId = billingSnapshot?.channelId ?? channelId;
  const channel = await prisma.channel.findFirst({
    where: accessibleChannelWhere(userId, effectiveChannelId),
    include: {
      models: {
        where: model
          ? { modelId: billingSnapshot?.upstreamModel ?? model, selected: true }
          : { selected: true },
        take: 1,
      },
    },
  });
  if (!channel) throw new Error("CHANNEL_NOT_FOUND");
  if (model && channel.models.length === 0 && !billingSnapshot?.bindingId) {
    throw new Error("MODEL_NOT_CONFIGURED");
  }
  const baseUrl = boundProviderBaseUrl(channel.baseUrl, execution?.baseUrl);
  const apiKeys = parseApiKeys(channel.encryptedApiKeys);
  if (!apiKeys.length) throw new Error("CHANNEL_API_KEY_MISSING");
  return {
    apiKey: apiKeys[0],
    model: billingSnapshot?.upstreamModel ?? model,
    billingSnapshot,
    apiKeys,
    baseUrl,
    channelId: channel.id,
    protocol: billingSnapshot?.protocol ?? channel.protocol,
    providerKey: billingSnapshot?.provider ?? channel.providerKey,
  };
}

function parseApiKeys(value: string) {
  try {
    const parsed = JSON.parse(decryptSecret(value)) as unknown;
    return Array.isArray(parsed)
      ? [
          ...new Set(
            parsed.flatMap((item) =>
              typeof item === "string" && item.trim() ? [item.trim()] : [],
            ),
          ),
        ]
      : [];
  } catch {
    return [];
  }
}
