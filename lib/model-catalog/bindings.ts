import { createHash } from "node:crypto";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/server/prisma";
import { manageableChannelWhere } from "@/lib/server/channel-access";
import { groupInfo, groupSelect } from "@/lib/channel-groups/service";
import { billingTransaction } from "@/lib/billing/transaction";
import { getPriceMultiplier } from "@/lib/billing/price-multiplier";
import { channelSchemes, catalogSchemes, checkPriceSpec, withPricePresets, type BaseScheme } from "@/lib/billing/model-schemes";
import { CatalogError, catalogModelInput } from "./contract";
import { bindingCapabilities } from "./binding-prices";
import { parseCatalogPrice, writeCatalogPrice } from "./service";
import { supportsBinding, type BindingChoice, type BindingPreview, type BindingScheme, type BindingSelection } from "./binding-contract";

const id = z.string().trim().min(1).max(1024);
const selection = z.object({
  action: z.enum(["bind", "unbind"]), bindingIds: z.array(id).min(1).max(200),
  catalogModelId: id.optional(), create: catalogModelInput.pick({ key: true, name: true }).optional(),
}).strict();
const confirmation = selection.extend({ revision: z.string().length(64), copyFrom: id.nullable() });
const choiceFields = {
  id: true, channelId: true, modelId: true, selected: true, catalogModelId: true,
  bindingVersion: true, modelType: true, capabilitiesJson: true,
  channel: { select: { name: true, enabled: true, providerKey: true, group: { select: groupSelect } } },
} as const;
type Row = Prisma.ProviderModelGetPayload<{ select: typeof choiceFields }>;

function choice(row: Row): BindingChoice {
  return {
    id: row.id, channelId: row.channelId, channelName: row.channel.name, enabled: row.channel.enabled,
    group: groupInfo(row.channel.group), selected: row.selected, catalogModelId: row.catalogModelId,
    upstream: row.modelId, capabilities: bindingCapabilities(row), bindingVersion: row.bindingVersion,
  };
}

export async function listBindingChoices(adminId: string) {
  const rows = await prisma.providerModel.findMany({
    where: { channel: manageableChannelWhere(adminId), OR: [{ selected: true }, { catalogModelId: { not: null } }] },
    orderBy: [{ modelId: "asc" }, { channel: { name: "asc" } }, { id: "asc" }],
    select: choiceFields,
  });
  return rows.map(choice);
}

function readSelection(raw: unknown) {
  const parsed = selection.safeParse(raw);
  if (!parsed.success) throw new CatalogError("请检查上游模型、目录标识和显示名称。");
  const { action, bindingIds, create, catalogModelId } = parsed.data;
  if (!!catalogModelId === !!create || (action === "unbind" && !catalogModelId) || new Set(bindingIds).size !== bindingIds.length)
    throw new CatalogError("请指定唯一的目录模型和不重复的渠道模型。");
  return parsed.data;
}

function displaySchemes(capability: string, schemes: BaseScheme[]): BindingScheme[] {
  return schemes.map(scheme => ({
    capability, specKey: scheme.specKey, active: scheme.active, preset: !!scheme.preset,
    rates: scheme.rates.map(({ unit, unitPrice }) => ({ unit, unitPrice: String(unitPrice) }))
      .sort((a, b) => a.unit.localeCompare(b.unit)),
  })).sort((a, b) => a.specKey.localeCompare(b.specKey));
}

function copyPlan(catalogModelId: string, scheme: BindingScheme) {
  return parseCatalogPrice({ catalogModelId, capability: scheme.capability, specKey: scheme.specKey, rates: scheme.rates, expectedVersion: 0 });
}

/** A migrated base must reproduce the whole source plan. Do not silently reactivate a disabled tier or add unrelated presets. */
function canCopyPrices(key: string, capabilities: string[], prices: BindingScheme[]) {
  if (!prices.length) return false;
  try {
    return capabilities.every(capability => {
      const rows = prices.filter(price => price.capability === capability);
      const peers: BaseScheme[] = [];
      for (const row of rows) {
        const plan = copyPlan("preview", row);
        if (peers.some(peer => peer.specKey === plan.specKey)) return false;
        checkPriceSpec(key, capability, plan.specKey, peers);
        peers.push({ specKey: plan.specKey, active: row.active, rates: plan.rates });
      }
      return withPricePresets(key, capability, peers).length === rows.length;
    });
  } catch { return false; }
}

const stale = () => new CatalogError("模型、绑定或价格已变化，请重新核对后再提交。", 409);
async function buildPreview(tx: Prisma.TransactionClient, adminId: string, request: BindingSelection): Promise<BindingPreview> {
  const { bindingIds, catalogModelId, create, action } = request;
  const rows = await tx.providerModel.findMany({
    where: { id: { in: bindingIds }, channel: manageableChannelWhere(adminId),
      ...(action === "bind" ? { selected: true, catalogModelId: null } : { catalogModelId }),
    },
    orderBy: { id: "asc" }, select: choiceFields,
  });
  if (rows.length !== bindingIds.length) throw stale();
  const candidates = rows.map(choice);
  const model = await tx.catalogModel.findUnique({
    where: catalogModelId ? { id: catalogModelId } : { key: create!.key },
    include: {
      _count: { select: { bindings: true } },
      priceSchemes: { orderBy: { id: "asc" }, include: { revisions: { orderBy: { version: "desc" }, take: 1 } } },
    },
  });
  if (create && model) throw new CatalogError("同标识模型已存在，请选择已有模型进行绑定。", 409);
  if (!create && !model) throw stale();
  const capabilities = [...new Set(candidates.flatMap(candidate => candidate.capabilities))];
  const target = model
    ? { key: model.key, name: model.name, enabled: model.enabled, capabilities: model.capabilities as string[] }
    : { ...create!, enabled: true, capabilities };
  if (action === "bind") {
    if (!target.enabled) throw new CatalogError("目录模型已停用，请先启用。");
    if (!Array.isArray(target.capabilities) || !candidates.every(candidate => supportsBinding(target, candidate)))
      throw new CatalogError("目录模型未覆盖所选上游模型的全部计费能力，请先核对能力。");
  }

  const [multiplier, legacy] = await Promise.all([
    getPriceMultiplier(tx),
    tx.modelPrice.findMany({
      where: { OR: rows.map(row => ({ provider: row.channel.providerKey, model: row.modelId })) },
      orderBy: { id: "asc" },
    }),
  ]);
  const catalog = capabilities.flatMap(capability => target.capabilities.includes(capability)
    ? displaySchemes(capability, withPricePresets(target.key, capability, catalogSchemes(model?.priceSchemes ?? [], capability))) : []);
  const firstBinding = action === "bind" && !model?._count.bindings && !model?.priceSchemes.length;
  const channels = candidates.map((candidate, index) => {
    const prices = candidate.capabilities.flatMap(capability => {
      const rates = legacy.filter(row => row.provider === rows[index].channel.providerKey && row.model === candidate.upstream && row.capability === capability);
      return displaySchemes(capability, withPricePresets(candidate.upstream, capability, channelSchemes(rates)));
    });
    const canCopy = firstBinding && capabilities.every(cap => candidate.capabilities.includes(cap)) && canCopyPrices(target.key, capabilities, prices);
    return { ...candidate, prices, canCopy };
  });
  const preview = { target, channels, catalog, globalMultiplier: multiplier.toFixed() };
  // The client acknowledges exactly the prices it saw. Recompute under the write transaction.
  const revision = createHash("sha256").update(JSON.stringify([
    action, model?.id, model?.version, model?._count.bindings, model?.priceSchemes.map(s => [s.id, s.version]),
    rows.map(row => row.channel.providerKey), preview,
  ])).digest("hex");
  return { ...preview, revision };
}

export async function previewBindings(adminId: string, raw: unknown) {
  const request = readSelection(raw);
  return prisma.$transaction(tx => buildPreview(tx, adminId, request), { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
}

export async function changeBindings(adminId: string, raw: unknown) {
  const parsed = confirmation.safeParse(raw);
  if (!parsed.success) throw new CatalogError("请先核对绑定和价格。");
  const { revision, copyFrom, ...selection } = parsed.data;
  const request = readSelection(selection);
  return billingTransaction(async tx => {
    const preview = await buildPreview(tx, adminId, request);
    if (revision !== preview.revision) throw stale();
    const source = preview.channels.find(channel => channel.id === copyFrom && channel.canCopy);
    if (copyFrom !== null && !source) throw new CatalogError("不能用该渠道的价格覆盖目录，请重新核对。", 409);
    let targetId = request.catalogModelId;
    if (request.create) {
      const data = await tx.catalogModel.create({ data: preview.target, select: { id: true } });
      targetId = data.id;
    }
    if (!targetId) throw stale();
    if (source) {
      for (const price of source.prices) await writeCatalogPrice(tx, copyPlan(targetId, price), price.active);
    }
    const result = await tx.providerModel.updateMany({
      where: {
        channel: manageableChannelWhere(adminId),
        OR: preview.channels.map(row => ({ id: row.id, bindingVersion: row.bindingVersion, catalogModelId: row.catalogModelId, selected: row.selected })),
      },
      data: { catalogModelId: request.action === "bind" ? targetId : null, bindingVersion: { increment: 1 } },
    });
    if (result.count !== preview.channels.length) throw stale();
    return { count: result.count, catalogModelId: targetId, copied: !!source };
  });
}
