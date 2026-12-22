import { type ModelPrice, Prisma } from "@prisma/client";
import type { ModelQuoteHints, PriceHint } from "./quote-hints";
import { validatePricePlan } from "@/lib/billing/pricing-contract";
import { prisma } from "@/lib/server/prisma";
import { accessibleChannelWhere, manageableChannelWhere } from "@/lib/server/channel-access";
import { groupInfo, groupSelect } from "@/lib/channel-groups/service";
import { CAPABILITY_BILLING_UNITS, type ModelPriceEntry } from "@/lib/billing/pricing-contract";
import { getPriceMultiplier, scaledRates } from "@/lib/billing/price-multiplier";
import { channelSchemes, catalogSchemes, withPricePresets } from "@/lib/billing/model-schemes";

export const selectedBindings = {
  where: { selected: true }, include: {
    catalogModel: { include: {
      priceSchemes: { include: { revisions: { orderBy: { version: "desc" as const }, take: 1 } } },
    } },
  },
} as const;
type Binding = Prisma.ProviderModelGetPayload<{ include: typeof selectedBindings.include }>;
type PriceChannel = { providerKey: string; models: Binding[] };

export function bindingCapabilities(binding: Pick<Binding, "capabilitiesJson" | "modelType">) {
  let modalities: unknown;
  try { modalities = JSON.parse(binding.capabilitiesJson).modalities; } catch { modalities = []; }
  const primary = binding.modelType === "llm" ? "text" : binding.modelType;
  return Object.keys(CAPABILITY_BILLING_UNITS).filter(capability =>
    primary === capability || (Array.isArray(modalities) && modalities.includes(capability)));
}

const priceKey = (provider: string, model: string, capability: string) => JSON.stringify([provider, model, capability]);

/** Only load prices for configured channels. Reuse this index across all specs in a workflow. */
export async function loadChannelPrices(client: Prisma.TransactionClient, channels: PriceChannel[]) {
  const identities = new Map<string, { provider: string; model: string }>();
  for (const channel of channels) for (const binding of channel.models) {
    if (!binding.catalogModel) identities.set(JSON.stringify([channel.providerKey, binding.modelId]), { provider: channel.providerKey, model: binding.modelId });
  }
  const rows = identities.size ? await client.modelPrice.findMany({ where: { OR: [...identities.values()] } }) : [];
  const byCapability = new Map<string, typeof rows>();
  for (const row of rows) {
    const key = priceKey(row.provider, row.model, row.capability);
    const group = byCapability.get(key) ?? [];
    group.push(row);
    byCapability.set(key, group);
  }
  return (provider: string, model: string, capability: string) => byCapability.get(priceKey(provider, model, capability)) ?? [];
}

export function bindingSchemes(binding: Binding, capability: string, rows: ModelPrice[]) {
  const model = binding.catalogModel;
  if (model) {
    if (!Array.isArray(model.capabilities) || !model.capabilities.includes(capability)) return [];
    return withPricePresets(model.key, capability, catalogSchemes(model.priceSchemes, capability));
  }
  return withPricePresets(binding.modelId, capability, channelSchemes(rows));
}

/** Resolve all visible options in one snapshot, exposing effective unit ranges only. */
export async function listRuntimeChannels(userId: string) {
  return prisma.$transaction(async tx => {
    const channels = await tx.channel.findMany({
      where: accessibleChannelWhere(userId),
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      include: { group: { select: groupSelect }, models: { ...selectedBindings, orderBy: { createdAt: "asc" } } },
    });
    const multiplier = await getPriceMultiplier(tx);
    const lookup = await loadChannelPrices(tx, channels);
    return channels.map(channel => {
      const group = groupInfo(channel.group);
      const models = channel.models.filter(binding => binding.catalogModel?.enabled !== false).map(binding => {
        const priceHints: ModelQuoteHints = {};
        for (const capability of bindingCapabilities(binding)) {
          const schemes = bindingSchemes(binding, capability, lookup(channel.providerKey, binding.modelId, capability));
          const ranges = new Map<string, PriceHint>();
          for (const scheme of schemes) {
            if (!scheme.active) continue;
            try { validatePricePlan(capability, scheme.rates); } catch { continue; }
            for (const { unit, unitPrice } of scaledRates(scheme.rates, multiplier, group.multiplier)) {
              const prior = ranges.get(unit);
              if (!prior) ranges.set(unit, { unit, min: unitPrice, max: unitPrice });
              else {
                const value = new Prisma.Decimal(unitPrice);
                if (value.lt(prior.min)) prior.min = unitPrice;
                if (value.gt(prior.max)) prior.max = unitPrice;
              }
            }
          }
          priceHints[capability] = [...ranges.values()];
        }
        const model = binding.catalogModel;
        return { ...binding, priceHints, catalogModel: model ? { id: model.id, name: model.name, key: model.key, enabled: model.enabled } : null };
      });
      return { ...channel, models };
    });
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
}

export async function listConfiguredPrices(user: { id: string; role: string; anonymous: boolean }, useOnly = false) {
  const admin = user.role === "ADMIN" && !user.anonymous && !useOnly;
  const [multiplier, channels] = await Promise.all([
    getPriceMultiplier(),
    prisma.channel.findMany({
      where: admin ? manageableChannelWhere(user.id) : accessibleChannelWhere(user.id),
      select: { id: true, providerKey: true, group: { select: groupSelect }, models: selectedBindings },
    }),
  ]);
  const lookup = await loadChannelPrices(prisma, channels);
  const prices: ModelPriceEntry[] = [];
  const seen = new Map<string, string[]>();
  for (const { id, providerKey, models, group } of channels) for (const binding of models) {
    const catalog = binding.catalogModel;
    if (!admin && catalog && !catalog.enabled) continue;
    for (const capability of bindingCapabilities(binding)) {
      const provider = catalog ? "catalog" : providerKey;
      const model = catalog?.key ?? binding.modelId;
      const channelGroup = groupInfo(group);
      const identity = JSON.stringify([catalog?.id, provider, model, capability, channelGroup.id]);
      const matching = seen.get(identity);
      if (matching) {
        if (!matching.includes(id)) matching.push(id);
        continue;
      }
      const channelIds = [id];
      seen.set(identity, channelIds);
      const schemes = bindingSchemes(binding, capability, lookup(providerKey, binding.modelId, capability));
      for (const scheme of schemes) {
        if (!admin && !scheme.active) continue;
        const rates = scaledRates(scheme.rates, multiplier, channelGroup.multiplier);
        rates.forEach((rate, index) => {
          const base = scheme.rates[index];
          prices.push({
            id: !channelGroup.id && base.id ? base.id : JSON.stringify([identity, scheme.specKey, rate.unit]),
            channelGroup, channelIds,
            provider, model, capability, specKey: scheme.specKey, active: scheme.active, ...rate,
            ...(catalog ? { catalogModelId: catalog.id, priceVersion: scheme.priceVersion ?? 0 } : {}),
            ...(admin ? { baseUnitPrice: base.unitPrice, preset: !!scheme.preset } : {}),
          });
        });
      }
    }
  }
  return { prices, ...(admin ? { multiplier: multiplier.toFixed() } : {}) };
}
