import type { Prisma } from "@prisma/client";
import { inferModelCapabilities, type ChannelProtocol } from "@/lib/agent/provider-types";
import { resolveVideoProductionCapabilities } from "@/lib/media/video-production-capabilities";
import { accessibleChannelWhere } from "@/lib/server/channel-access";
import { shotRange } from "./story-shot-plan";

// Use the same ordering as the studio chooser, without reading any provider credentials.
export async function projectShotRange(
  tx: Pick<Prisma.TransactionClient, "channel">, userId: string, videoModel?: string | null,
) {
  const channels = await tx.channel.findMany({
    where: accessibleChannelWhere(userId),
    orderBy: { createdAt: "asc" },
    select: { id: true, protocol: true, models: {
      where: { selected: true }, orderBy: { createdAt: "asc" },
      select: { id: true, modelId: true, modelType: true, capabilitiesJson: true },
    } },
  });
  let first;
  for (const channel of channels) for (const row of channel.models) {
    const model = row.modelId || row.id;
    const protocol = channel.protocol as ChannelProtocol;
    let capabilities;
    try { capabilities = JSON.parse(row.capabilitiesJson); } catch { /* infer from provider */ }
    const enabled = Array.isArray(capabilities?.modalities) && capabilities.modalities.includes("video");
    if (row.modelType !== "video" && !enabled && !inferModelCapabilities(model, protocol).modalities.includes("video")) continue;
    const provider = { protocol, model, capabilities };
    first ??= provider;
    if (model === videoModel || channel.id + "::" + model === videoModel)
      return shotRange(resolveVideoProductionCapabilities(provider));
  }
  return first ? shotRange(resolveVideoProductionCapabilities(first)) : { minDurationSeconds: 1, maxDurationSeconds: 15 };
}
