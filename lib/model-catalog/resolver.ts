import { prisma } from "@/lib/server/prisma";
import { Prisma } from "@prisma/client";
import { decryptSecret, encryptSecret } from "@/lib/server/crypto";
import { accessibleChannelWhere } from "@/lib/server/channel-access";
import { currentModelBilling } from "@/lib/billing/context";
import { CAPABILITY_BILLING_UNITS } from "@/lib/billing/pricing-contract";
import { CatalogError, billingSnapshotSchema, billingSnapshotSetSchema, requireSnapshotPrice, type BillingModelSnapshot, type BillingSnapshotSet } from "./contract";
import { priceSpecMatches, selectPriceSpec } from "./specification";

const include = {
  models: { where: { selected: true }, include: {
    catalogModel: { include: {
      priceSchemes: { include: { revisions: { orderBy: { version: "desc" as const }, take: 1 } } },
    } },
  } },
} as const;
type Channel = Prisma.ChannelGetPayload<{ include: typeof include }>;

function bindingSupports(binding: Channel["models"][number], capability: string) {
  let modalities: unknown;
  try { modalities = JSON.parse(binding.capabilitiesJson).modalities; } catch { modalities = []; }
  return binding.modelType === capability || (capability === "text" && binding.modelType === "llm") || (Array.isArray(modalities) && modalities.includes(capability));
}

async function snapshotFor(channel: Channel, binding: Channel["models"][number], capability: string, legacy = false, client: Prisma.TransactionClient = prisma, parameters: Record<string, unknown> = {}, capturedSpec?: string): Promise<BillingModelSnapshot> {
  const model = !legacy ? binding.catalogModel : null;
  const base = { schemaVersion: 1 as const, channelId: channel.id, bindingId: binding.id, bindingVersion: binding.bindingVersion,
    provider: channel.providerKey, upstreamModel: binding.modelId, capability, protocol: channel.protocol,
    executionConfig: encryptSecret(JSON.stringify({ baseUrl: channel.baseUrl, capabilitiesJson: binding.capabilitiesJson })), specKey: "default" as const };
  if (model) {
    const capabilities = Array.isArray(model.capabilities) ? model.capabilities : [];
    const schemes = model.priceSchemes.filter(value => value.capability === capability);
    let scheme: typeof schemes[number] | undefined;
    try { scheme = capturedSpec ? schemes.find(value => value.specKey === capturedSpec) : selectPriceSpec(schemes, parameters); }
    catch (error) { throw new CatalogError(error instanceof Error ? error.message : "计费规格冲突"); }
    const revision = scheme?.revisions[0];
    return { ...base, specKey: scheme?.specKey ?? capturedSpec ?? "default", mode: "catalog", catalogModelId: model.id, catalogKey: model.key, catalogName: model.name,
      schemeId: scheme?.id, priceVersion: scheme?.version,
      rates: bindingSupports(binding, capability) && model.enabled && capabilities.includes(capability) && scheme?.active && revision?.active
        ? revision.rates as BillingModelSnapshot["rates"] : [] };
  }
  const prices = await client.modelPrice.findMany({ where: { provider: channel.providerKey, model: binding.modelId, capability, active: true }, select: { unit: true, unitPrice: true } });
  return { ...base, mode: "legacy", rates: prices.map(price => ({ unit: price.unit, unitPrice: price.unitPrice.toString() })) };
}

export function billingSnapshotExecution(snapshot: BillingModelSnapshot): { baseUrl?: string; capabilitiesJson?: string } {
  if (!snapshot.executionConfig) return {};
  const config: unknown = JSON.parse(decryptSecret(snapshot.executionConfig));
  if (!config || typeof config !== "object" || Array.isArray(config)) throw new CatalogError("模型执行快照无效", 409);
  const { baseUrl, capabilitiesJson } = config as Record<string, unknown>;
  if (typeof baseUrl !== "string" || typeof capabilitiesJson !== "string") throw new CatalogError("模型执行快照无效", 409);
  return { baseUrl, capabilitiesJson };
}

function matches(snapshot: BillingModelSnapshot, model: string, channelId?: string, provider?: string) {
  return (!channelId || snapshot.channelId === channelId) && (!provider || channelId || snapshot.provider === provider) &&
    (snapshot.upstreamModel === model || `catalog:${snapshot.catalogModelId}` === model);
}

/** Called only at server-owned submission boundaries. Captures even missing prices, which fail when used. */
export async function captureBillingSnapshotSet(userId: string): Promise<BillingSnapshotSet> {
  return prisma.$transaction(async tx => {
    const result: BillingModelSnapshot[] = [];
    const selected = await tx.channel.findMany({ where: accessibleChannelWhere(userId), orderBy: [{ createdAt: "asc" }, { id: "asc" }], include });
    for (const channel of selected) for (const binding of channel.models) {
      for (const capability of Object.keys(CAPABILITY_BILLING_UNITS).filter(value => bindingSupports(binding, value))) {
        const specs = new Set(["default", ...binding.catalogModel?.priceSchemes.filter(value => value.capability === capability).map(value => value.specKey) ?? []]);
        for (const spec of specs) result.push(await snapshotFor(channel, binding, capability, false, tx, {}, spec));
      }
    }
    return { schemaVersion: 1 as const, models: result };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
}

export async function resolveBillingModel(input: {
  userId?: string; channelId?: string; provider?: string; model: string; capability: string;
  snapshot?: unknown; snapshots?: BillingSnapshotSet; allowMissing?: boolean; legacy?: boolean;
  parameters?: Record<string, unknown>;
}): Promise<BillingModelSnapshot> {
  const context = currentModelBilling();
  const userId = input.userId ?? context?.userId;
  const frozenSet = input.snapshots ?? context?.billingSnapshots;
  let frozen: BillingModelSnapshot | undefined;
  if (input.snapshot !== undefined) frozen = billingSnapshotSchema.parse(input.snapshot);
  else if (frozenSet) {
    const candidates = billingSnapshotSetSchema.parse(frozenSet).models.filter(value => value.capability === input.capability && matches(value, input.model, input.channelId, input.provider));
    // Preserve ordered channel selection, then resolve the spec only within that binding.
    const first = candidates[0];
    try { frozen = selectPriceSpec(candidates.filter(value => value.channelId === first?.channelId && value.bindingId === first?.bindingId), input.parameters); }
    catch (error) { throw new CatalogError(error instanceof Error ? error.message : "计费规格冲突"); }
  }
  if (frozenSet && !frozen) throw new CatalogError("该模型不在任务提交时的冻结范围内，请重新创建任务", 409);
  if (frozen) {
    if (frozen.capability !== input.capability || !matches(frozen, input.model, input.channelId, input.provider)) throw new CatalogError("模型计费快照与请求不一致", 409);
    if (input.parameters && !priceSpecMatches(frozen.specKey, input.parameters)) throw new CatalogError("任务规格与冻结价格不一致，请重新创建任务", 409);
    if (frozen.channelId) {
      if (!userId || !await prisma.channel.findFirst({ where: accessibleChannelWhere(userId, frozen.channelId), select: { id: true } })) throw new CatalogError("冻结渠道已停用或无权使用", 403);
    }
    return input.allowMissing ? frozen : requireSnapshotPrice(frozen);
  }
  if (input.channelId || input.model.startsWith("catalog:")) {
    if (!userId) throw new CatalogError("模型解析缺少用户身份", 403);
    const channelWhere = { ...accessibleChannelWhere(userId, input.channelId),
      ...(input.model.startsWith("catalog:") ? { models: { some: { catalogModelId: input.model.slice(8), selected: true } } } : {}) },
      ordering = [{ createdAt: "asc" as const }, { id: "asc" as const }];
    const candidates = input.channelId ? [await prisma.channel.findFirst({ where: channelWhere, orderBy: ordering, include })] : await prisma.channel.findMany({ where: channelWhere, orderBy: ordering, include });
    const channel = candidates.find(value => value?.models.some(binding => (binding.modelId === input.model || `catalog:${binding.catalogModelId}` === input.model) && bindingSupports(binding, input.capability)));
    if (!channel) throw new CatalogError("模型渠道不存在或无权使用", 403);
    const binding = channel.models.find(value => (value.modelId === input.model || `catalog:${value.catalogModelId}` === input.model) && bindingSupports(value, input.capability));
    if (!binding) throw new CatalogError("渠道未绑定此模型", 400);
    const snapshot = await snapshotFor(channel, binding, input.capability, input.legacy ?? context?.legacyPricing, prisma, input.parameters);
    return input.allowMissing ? snapshot : requireSnapshotPrice(snapshot);
  }
  if (!input.provider) throw new CatalogError("模型缺少供应商或渠道，已停止调用");
  // Older callers identify a model by provider/name. Once mapped, that identity must
  // also use catalog pricing; an absent catalog price must never select an old rate.
  if (userId && !(input.legacy ?? context?.legacyPricing)) {
    const candidates = await prisma.channel.findMany({
      where: { ...accessibleChannelWhere(userId), providerKey: input.provider,
        models: { some: { modelId: input.model, selected: true, catalogModelId: { not: null } } } },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }], include,
    });
    for (const channel of candidates) {
      const binding = channel.models.find(value => value.catalogModelId && value.modelId === input.model && bindingSupports(value, input.capability));
      if (!binding) continue;
      const snapshot = await snapshotFor(channel, binding, input.capability, false, prisma, input.parameters);
      return input.allowMissing ? snapshot : requireSnapshotPrice(snapshot);
    }
    if (candidates.length) throw new CatalogError("统一模型绑定不支持请求能力");
  }
  const prices = await prisma.modelPrice.findMany({ where: { provider: input.provider, model: input.model, capability: input.capability, active: true }, select: { unit: true, unitPrice: true } });
  const snapshot: BillingModelSnapshot = { schemaVersion: 1, mode: "legacy", provider: input.provider, upstreamModel: input.model,
    capability: input.capability, specKey: "default", rates: prices.map(price => ({ unit: price.unit, unitPrice: price.unitPrice.toString() })) };
  return input.allowMissing ? snapshot : requireSnapshotPrice(snapshot);
}

export async function billingRates(input: Parameters<typeof resolveBillingModel>[0]) {
  return (await resolveBillingModel({ ...input, allowMissing: true })).rates;
}
