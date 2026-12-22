import { Prisma } from "@prisma/client";
import { priceUsage } from "@/lib/billing/pricing";
import { mediaBillingUsage } from "@/lib/billing/service";
import { isProductionTextProtocol } from "@/lib/llm/text-protocol";
import { projectImageParameters } from "@/lib/media/project-asset-tasks";
import { videoRequestDurations } from "@/lib/media/video-duration";
import { normalizeVideoProductionParameters, resolveVideoProductionCapabilities, videoProductionIssues } from "@/lib/media/video-production-capabilities";
import { projectModelKey } from "@/lib/model-catalog/choices";
import type { BillingModelSnapshot } from "@/lib/model-catalog/contract";
import { captureBillingSnapshotSet } from "@/lib/model-catalog/resolver";
import { selectPriceSpec } from "@/lib/model-catalog/specification";
import { soundPolicyAudioMode, type ProductionConfigurationSnapshot } from "@/lib/production-configuration/contract";
import { isOfficialVideoProtocol, officialVideoModel } from "@/lib/providers/media/official/catalog";
import { videoDefaults } from "@/lib/providers/media/official/parameters";
import { isMediaChannelProtocol } from "@/lib/providers/media/registry";
import { accessibleChannelWhere } from "@/lib/server/channel-access";
import { prisma } from "@/lib/server/prisma";
import type { MediaGenerationDefaults } from "@/lib/settings/runtime-contract";
import type { ProductionChoice, ProductionGoal } from "./director-production-contract";

type QuoteInput = {
  userId: string;
  stage: ProductionGoal;
  defaults: MediaGenerationDefaults;
  configuration: ProductionConfigurationSnapshot;
  preferred?: string | null;
  required?: { channelId?: string; model?: string };
  durations: number[];
  prompts: string[];
};

export function quoteProductionRequests(
  schemes: BillingModelSnapshot[],
  requests: Record<string, unknown>[],
  text: boolean,
) {
  let total = new Prisma.Decimal(0);
  let free = true;
  const official = officialVideoModel(schemes[0]?.protocol, schemes[0]?.upstreamModel);
  for (const request of requests) {
    const scheme = selectPriceSpec(schemes, official ? videoDefaults(official, request) : request);
    if (!scheme?.rates.length) return { amount: null, free: false };
    const usage = mediaBillingUsage(request);
    const { amount } = priceUsage(scheme.rates, text
      ? { ...usage, inputTokens: Math.ceil((usage.inputCharacters ?? 0) * 1.5) + 1500, outputTokens: 4096 }
      : usage);
    total = total.add(amount);
    if (scheme.rates.some(rate => !new Prisma.Decimal(rate.unitPrice).isZero())) free = false;
  }
  return { amount: total.toString(), free };
}

// Compare the selected bindings in one rate snapshot. Only final display values leave the server.
export async function productionChoices(input: QuoteInput) {
  const { stage, defaults, preferred, configuration, prompts, userId, required } = input;
  const kind = stage === "script" || stage === "board" ? "text" : stage === "video" ? "video" : "image";
  const [{ models }, channels] = await Promise.all([
    captureBillingSnapshotSet(userId),
    prisma.channel.findMany({ where: accessibleChannelWhere(userId, required?.channelId),
      orderBy: { id: "asc" },
      select: { id: true, name: true, protocol: true,
        models: { where: { selected: true, modelId: required?.model }, orderBy: { id: "asc" },
          select: { id: true, modelId: true, capabilitiesJson: true, catalogModel: { select: { enabled: true } } } } },
    }),
  ]);
  const choices: ProductionChoice[] = [];
  for (const channel of channels) for (const row of channel.models) {
    if (row.catalogModel?.enabled === false) continue;
    const schemes = models.filter(item => item.bindingId === row.id && item.capability === kind);
    if (!schemes.length) continue;
    const protocol = channel.protocol;
    const model = row.modelId;
    let capabilities;
    try { capabilities = JSON.parse(row.capabilitiesJson); } catch { capabilities = {}; }
    const base = { channelId: channel.id, channel: channel.name, model,
      structured: Boolean(capabilities?.supportsStructuredOutputs),
      channelGroup: schemes[0].channelGroup,
      preferred: preferred === model || preferred === row.id ||
        preferred === projectModelKey({ id: row.id, channelId: channel.id, modelId: model }), seconds: 0 };
    if (kind === "text") {
      if (!isProductionTextProtocol(protocol)) continue;
      const requests = prompts.map(prompt => ({ prompt }));
      choices.push({ ...base, id: row.id, requests: requests.length,
        ...quoteProductionRequests(schemes, requests, true) });
      continue;
    }
    if (!isMediaChannelProtocol(protocol)) continue;
    const definition = officialVideoModel(protocol, model);
    if (isOfficialVideoProtocol(protocol) && (kind !== "video" || !definition)) continue;
    if (kind === "image") {
      const options = Array.isArray(capabilities?.resolutions) ? capabilities.resolutions : [];
      const resolutions = options.length ? options.filter((item: unknown) => typeof item === "string" && /^(1|2|4)k$/i.test(item)) : [];
      for (const resolution of new Set<string>(resolutions.length ? resolutions : [defaults.imageGenerationResolution])) {
        const parameters = projectImageParameters({ mediaDefaults: defaults, resolution,
          ratio: stage === "assets" ? defaults.imageGenerationRatio : defaults.videoGenerationRatio });
        const requests = prompts.map(prompt => ({ ...parameters, prompt }));
        choices.push({ ...base, id: row.id + ":" + resolution, resolution, requests: requests.length,
          ...quoteProductionRequests(schemes, requests, false) });
      }
      continue;
    }
    const video = { protocol, model, capabilities };
    const options = resolveVideoProductionCapabilities(video).resolutions;
    for (const resolution of new Set(options?.length ? options : [defaults.videoGenerationResolution])) {
      const limits = resolveVideoProductionCapabilities({ ...video, resolution });
      const ratio = defaults.videoGenerationRatio;
      if (limits.ratios && !limits.ratios.includes(ratio)) continue;
      if (videoProductionIssues(limits, configuration.sound).some(item => item.blocking)) continue;
      if ((definition?.minImages ?? 0) > 1) continue;
      const requests = input.durations.flatMap((durationSeconds, index) =>
        videoRequestDurations({ ...limits, durationSeconds }).map(duration => {
          const normalized = normalizeVideoProductionParameters({ model, protocol, capabilities: limits,
            ratio, resolution, durationSeconds: duration, mode: "reference" });
          return { ...normalized, prompt: prompts[index], videoMode: "reference",
            audioMode: soundPolicyAudioMode(configuration.sound) };
        }));
      choices.push({ ...base, id: row.id + ":" + resolution, resolution, requests: requests.length,
        seconds: requests.reduce((total, request) => total + request.durationSeconds, 0),
        ...quoteProductionRequests(schemes, requests, false) });
    }
  }
  return { choices, snapshots: models };
}
