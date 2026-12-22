import { officialVideoModel } from "@/lib/providers/media/official/catalog";
import { videoDefaults } from "@/lib/providers/media/official/parameters";
import { prisma } from "@/lib/server/prisma";
import { Prisma } from "@prisma/client";
import { decryptSecret, encryptSecret } from "@/lib/server/crypto";
import { accessibleChannelWhere } from "@/lib/server/channel-access";
import { groupInfo, groupSelect } from "@/lib/channel-groups/service";
import { currentModelBilling } from "@/lib/billing/context";
import { getPriceMultiplier, scaledRates } from "@/lib/billing/price-multiplier";
import { channelSchemes, type BaseScheme } from "@/lib/billing/model-schemes";
import { bindingCapabilities, bindingSchemes, loadChannelPrices, selectedBindings } from "./binding-prices";
import { CatalogError, billingSnapshotSchema, billingSnapshotSetSchema, requireSnapshotPrice, type BillingModelSnapshot, type BillingSnapshotSet } from "./contract";
import { priceSpecMatches, selectPriceSpec } from "./specification";

const include = { models: selectedBindings, group: { select: groupSelect } } as const;
type Channel = Prisma.ChannelGetPayload<{ include: typeof include }>;
type Binding = Channel["models"][number];

function bindingSupports(binding: Binding, capability: string) {
  return bindingCapabilities(binding).includes(capability);
}

function priceParameters(protocol: string | undefined, model: string, parameters?: Record<string, unknown>) {
  const definition = officialVideoModel(protocol, model);
  return definition && parameters ? videoDefaults(definition, parameters) : parameters;
}

function chooseScheme(schemes: BaseScheme[], parameters?: Record<string, unknown>) {
  try { return selectPriceSpec(schemes, parameters); }
  catch (error) { throw new CatalogError(error instanceof Error ? error.message : "计费规格冲突"); }
}

function executionFor(channel: Channel, binding: Binding) {
  return encryptSecret(JSON.stringify({ baseUrl: channel.baseUrl, capabilitiesJson: binding.capabilitiesJson }));
}

function snapshotFor(channel: Channel, binding: Binding, capability: string, scheme: BaseScheme | undefined, multiplier: Prisma.Decimal, executionConfig = executionFor(channel, binding)): BillingModelSnapshot {
  const model = binding.catalogModel;
  const group = groupInfo(channel.group);
  return { schemaVersion: 1, channelId: channel.id, bindingId: binding.id, bindingVersion: binding.bindingVersion,
    channelGroup: { id: group.id, name: group.name, multiplier: group.multiplier }, globalMultiplier: multiplier.toFixed(),
    provider: channel.providerKey, upstreamModel: binding.modelId, capability, protocol: channel.protocol,
    executionConfig,
    specKey: scheme?.specKey ?? "default",
    ...(model ? { mode: "catalog", catalogModelId: model.id, catalogKey: model.key, catalogName: model.name,
      schemeId: scheme?.schemeId, priceVersion: scheme?.priceVersion } : { mode: "legacy" }),
    rates: scheme?.active && (!model || model.enabled) ? scaledRates(scheme.rates, multiplier, group.multiplier) : [] };
}

async function currentSnapshot(channel: Channel, binding: Binding, capability: string, legacy: boolean, parameters?: Record<string, unknown>) {
  const [multiplier, rows] = await Promise.all([
    getPriceMultiplier(),
    binding.catalogModel && !legacy ? [] : prisma.modelPrice.findMany({
      where: { provider: channel.providerKey, model: binding.modelId, capability },
    }),
  ]);
  const target = legacy ? { ...binding, catalogModel: null } : binding;
  const schemes = legacy ? channelSchemes(rows) : bindingSchemes(target, capability, rows);
  return snapshotFor(legacy ? { ...channel, group: null } : channel, target, capability,
    chooseScheme(schemes, priceParameters(channel.protocol, binding.modelId, parameters)), multiplier);
}

export function billingSnapshotExecution(snapshot: BillingModelSnapshot): { baseUrl?: string; capabilitiesJson?: string } {
  if (!snapshot.executionConfig) return {};
  const config: unknown = JSON.parse(decryptSecret(snapshot.executionConfig));
  if (!config || typeof config !== "object" || Array.isArray(config)) throw new CatalogError("模型执行快照无效", 409);
  const { baseUrl, capabilitiesJson } = config as Record<string, unknown>;
  if (typeof baseUrl !== "string" || typeof capabilitiesJson !== "string") throw new CatalogError("模型执行快照无效", 409);
  return { baseUrl, capabilitiesJson };
}

function requireUnambiguousRoute(routes: { groupId?: string | null; catalogModelId?: string | null }[]) {
  if (new Set(routes.map(route => JSON.stringify([route.groupId, route.catalogModelId]))).size > 1) {
    throw new CatalogError("该模型有多条计价路径，请明确选择渠道后重试", 409);
  }
}

function matches(snapshot: BillingModelSnapshot, model: string, channelId?: string, provider?: string) {
  return (!channelId || snapshot.channelId === channelId) && (!provider || channelId || snapshot.provider === provider) &&
    (snapshot.upstreamModel === model || (!!snapshot.catalogModelId && `catalog:${snapshot.catalogModelId}` === model));
}

/** Called only at server-owned submission boundaries. Captures even missing prices, which fail when used. */
export async function captureBillingSnapshotSet(userId: string): Promise<BillingSnapshotSet> {
  return prisma.$transaction(async tx => {
    const result: BillingModelSnapshot[] = [];
    const selected = await tx.channel.findMany({ where: accessibleChannelWhere(userId), orderBy: [{ createdAt: "asc" }, { id: "asc" }], include });
    const multiplier = await getPriceMultiplier(tx);
    const lookup = await loadChannelPrices(tx, selected);
    for (const channel of selected) for (const binding of channel.models) {
      const execution = executionFor(channel, binding);
      for (const capability of bindingCapabilities(binding)) {
        const schemes = bindingSchemes(binding, capability, lookup(channel.providerKey, binding.modelId, capability));
        if (!schemes.some(scheme => scheme.specKey === "default")) {
          result.push(snapshotFor(channel, binding, capability, undefined, multiplier, execution));
        }
        for (const scheme of schemes) result.push(snapshotFor(channel, binding, capability, scheme, multiplier, execution));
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
    if (!input.channelId) requireUnambiguousRoute(candidates.map(value => ({
      groupId: value.channelGroup?.id, catalogModelId: value.catalogModelId,
    })));
    // Preserve ordered channel selection, then resolve the spec only within that binding.
    const first = candidates[0];
    try { frozen = selectPriceSpec(candidates.filter(value => value.channelId === first?.channelId && value.bindingId === first?.bindingId),
      first && priceParameters(first.protocol, first.upstreamModel, input.parameters)); }
    catch (error) { throw new CatalogError(error instanceof Error ? error.message : "计费规格冲突"); }
  }
  if (frozenSet && !frozen) throw new CatalogError("该模型不在任务提交时的冻结范围内，请重新创建任务", 409);
  if (frozen) {
    if (frozen.capability !== input.capability || !matches(frozen, input.model, input.channelId, input.provider)) throw new CatalogError("模型计费快照与请求不一致", 409);
    if (input.parameters && !priceSpecMatches(frozen.specKey, priceParameters(frozen.protocol, frozen.upstreamModel, input.parameters)))
      throw new CatalogError("任务规格与冻结价格不一致，请重新创建任务", 409);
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
    const eligible = candidates.flatMap(channel => channel ? channel.models
      .filter(binding => (input.model.startsWith("catalog:")
        ? !!binding.catalogModelId && `catalog:${binding.catalogModelId}` === input.model
        : binding.modelId === input.model) && bindingSupports(binding, input.capability))
      .map(binding => ({ channel, binding })) : []);
    if (!eligible.length) throw new CatalogError("模型渠道不存在或无权使用", 403);
    if (!input.channelId) requireUnambiguousRoute(eligible.map(({ channel, binding }) => ({
      groupId: channel.group?.id, catalogModelId: binding.catalogModelId,
    })));
    const { channel, binding } = eligible[0];
    const snapshot = await currentSnapshot(channel, binding, input.capability, input.legacy ?? context?.legacyPricing ?? false, input.parameters);
    return input.allowMissing ? snapshot : requireSnapshotPrice(snapshot);
  }
  if (!input.provider) throw new CatalogError("模型缺少供应商或渠道，已停止调用");
  // Older callers identify a model by provider/name. Once mapped, that identity must
  // also use catalog pricing; an absent catalog price must never select an old rate.
  if (userId && !(input.legacy ?? context?.legacyPricing)) {
    const candidates = await prisma.channel.findMany({
      where: { ...accessibleChannelWhere(userId), providerKey: input.provider,
        models: { some: { modelId: input.model, selected: true } } },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }], include,
    });
    const matches = candidates.flatMap(channel => channel.models
      .filter(binding => binding.modelId === input.model).map(binding => ({ channel, binding })));
    const supported = matches.filter(({ binding }) => bindingSupports(binding, input.capability));
    requireUnambiguousRoute(supported.map(({ channel, binding }) => ({
      groupId: channel.group?.id, catalogModelId: binding.catalogModelId,
    })));
    const found = supported[0];
    if (found) {
      const snapshot = await currentSnapshot(found.channel, found.binding, input.capability, false, input.parameters);
      return input.allowMissing ? snapshot : requireSnapshotPrice(snapshot);
    }
    if (matches.length) throw new CatalogError("模型绑定不支持请求能力");
    // Only unregistered historical providers may use their standalone prices.
    const configured = await prisma.channel.findFirst({
      where: { providerKey: input.provider, models: { some: { modelId: input.model } } },
      select: { id: true },
    });
    if (configured) throw new CatalogError("模型渠道不存在或无权使用", 403);
  }
  // Historical provider-only calls cannot acquire a preset for an unconfigured model.
  const [prices, multiplier] = await Promise.all([
    prisma.modelPrice.findMany({ where: { provider: input.provider, model: input.model, capability: input.capability } }),
    getPriceMultiplier(),
  ]);
  const scheme = chooseScheme(channelSchemes(prices), input.parameters);
  const snapshot: BillingModelSnapshot = { schemaVersion: 1, mode: "legacy", provider: input.provider, upstreamModel: input.model,
    capability: input.capability, specKey: scheme?.specKey ?? "default", rates: scheme?.active ? scaledRates(scheme.rates, multiplier) : [] };
  return input.allowMissing ? snapshot : requireSnapshotPrice(snapshot);
}

export async function billingRates(input: Parameters<typeof resolveBillingModel>[0]) {
  return (await resolveBillingModel({ ...input, allowMissing: true })).rates;
}
