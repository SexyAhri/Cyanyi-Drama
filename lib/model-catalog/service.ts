import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/server/prisma";
import { bindingCapabilities } from "./binding-prices";
import { manageableChannelWhere } from "@/lib/server/channel-access";
import { billingTransaction } from "@/lib/billing/transaction";
import {
  validatePricePlan,
} from "@/lib/billing/pricing-contract";
import { CatalogError, catalogModelInput, catalogPriceInput } from "./contract";
import { catalogSchemes, checkPriceSpec, withPricePresets, writableSpecKey } from "@/lib/billing/model-schemes";
import { normalizePriceSpec } from "./specification";

export async function listCatalogModels(adminId?: string) {
  return prisma.catalogModel.findMany({
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    include: {
      ...(adminId ? { _count: { select: { bindings: { where: { channel: manageableChannelWhere(adminId) } } } } } : {}),
      priceSchemes: {
        include: { revisions: { orderBy: { version: "desc" }, take: 1 } },
      },
    },
  });
}

export async function saveCatalogModel(raw: unknown) {
  const input = catalogModelInput.safeParse(raw);
  if (!input.success)
    throw new CatalogError("请填写合法的模型标识、名称、能力和预期版本");
  const { id, expectedVersion, ...data } = input.data;
  if (new Set(data.capabilities).size !== data.capabilities.length)
    throw new CatalogError("模型能力不能重复");
  try {
    if (!id) {
      if (expectedVersion !== 0)
        throw new CatalogError("模型版本冲突，请刷新后重试", 409);
      return await prisma.catalogModel.create({ data });
    }
    return await billingTransaction(async (tx) => {
      const current = await tx.catalogModel.findUnique({ where: { id } });
      if (!current) throw new CatalogError("统一模型不存在", 404);
      if (current.key !== data.key)
        throw new CatalogError("模型标识创建后不可修改，请仅修改显示名称");
      if (Array.isArray(current.capabilities) && current.capabilities.some(cap => !data.capabilities.some(next => next === cap))) {
        const bindings = await tx.providerModel.findMany({
          where: { catalogModelId: id }, select: { modelType: true, capabilitiesJson: true },
        });
        const allowed = new Set<string>(data.capabilities);
        if (bindings.some(binding => bindingCapabilities(binding).some(capability => !allowed.has(capability))))
          throw new CatalogError("有渠道仍在使用要移除的能力，请先解绑相关模型。", 409);
      }
      const updated = await tx.catalogModel.updateMany({
        where: { id, version: expectedVersion },
        data: { ...data, version: { increment: 1 } },
      });
      if (!updated.count)
        throw new CatalogError("模型已被其他管理员修改，请刷新后比较", 409);
      return tx.catalogModel.findUniqueOrThrow({ where: { id } });
    });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    )
      throw new CatalogError("模型标识已存在", 409);
    throw error;
  }
}

export function parseCatalogPrice(raw: unknown) {
  const parsed = catalogPriceInput.safeParse(raw);
  if (!parsed.success)
    throw new CatalogError(
      "统一模型价格参数无效，请提供模型、计费项和预期版本",
    );
  const { capability } = parsed.data;
  if (capability === "text" && parsed.data.specKey !== "default") throw new CatalogError("文本计价使用默认规格；Token 分量在同一方案内配置");
  const rates = parsed.data.rates.map((rate) => {
    if (typeof rate.unitPrice === "string" && !rate.unitPrice.trim())
      throw new CatalogError("单价不能为空，免费请明确填写 0");
    let value: Prisma.Decimal;
    try {
      value = new Prisma.Decimal(rate.unitPrice);
    } catch {
      throw new CatalogError("单价格式无效");
    }
    if (
      !value.isFinite() ||
      value.lt(0) ||
      value.gte("1000000000000") ||
      value.decimalPlaces() > 6
    )
      throw new CatalogError("单价须为非负数，小于一万亿元，最多 6 位小数");
    return { unit: rate.unit, unitPrice: value.toString() };
  });
  try {
    validatePricePlan(capability, rates);
  } catch (error) {
    throw new CatalogError(
      error instanceof Error ? error.message : "价格方案无效",
    );
  }
  return { ...parsed.data, rates };
}

export async function saveCatalogPrice(raw: unknown, active = true) {
  const input = parseCatalogPrice(raw);
  return billingTransaction(tx => writeCatalogPrice(tx, input, active));
}

export async function writeCatalogPrice(tx: Prisma.TransactionClient, input: ReturnType<typeof parseCatalogPrice>, active: boolean) {
  const { catalogModelId, capability, specKey: normalized, expectedVersion, rates } = input;
  const model = await tx.catalogModel.findUnique({
    where: { id: catalogModelId },
  });
  if (!model) throw new CatalogError("统一模型不存在", 404);
  if (
    !Array.isArray(model.capabilities) ||
    !model.capabilities.includes(capability)
  )
    throw new CatalogError("模型未声明此能力");
  const peers = await tx.catalogPriceScheme.findMany({ where: { catalogModelId, capability }, select: { specKey: true } });
  const specKey = checkPriceSpec(model.key, capability, normalized, peers);
  const key = { catalogModelId, capability, specKey };
  const scheme = await tx.catalogPriceScheme.upsert({
    where: { catalogModelId_capability_specKey: key },
    create: key,
    update: {},
  });
  const claimed = await tx.catalogPriceScheme.updateMany({
    where: { id: scheme.id, version: expectedVersion },
    data: { version: { increment: 1 }, active },
  });
  if (!claimed.count)
    throw new CatalogError("价格版本冲突，请刷新并比较当前方案", 409);
  const revision = await tx.catalogPriceRevision.create({
    data: {
      schemeId: scheme.id,
      version: expectedVersion + 1,
      rates,
      active,
    },
  });
  return {
    schemeId: scheme.id,
    model: model.key,
    catalogModelId,
    capability,
    specKey,
    version: revision.version,
    active,
    rates,
  };
}

export async function disableCatalogPrice(catalogModelId: string, capability: string, spec: string, expectedVersion: number) {
  const specKey = writableSpecKey(capability, spec);
  const model = await prisma.catalogModel.findUnique({
    where: { id: catalogModelId },
    include: { priceSchemes: { where: { capability }, include: { revisions: { orderBy: { version: "desc" }, take: 1 } } } },
  });
  if (!model) throw new CatalogError("统一模型不存在", 404);
  const scheme = withPricePresets(model.key, capability, catalogSchemes(model.priceSchemes, capability))
    .find(value => normalizePriceSpec(value.specKey) === specKey);
  if (!scheme) throw new CatalogError("模型尚未配置此规格", 404);
  if ((scheme.priceVersion ?? 0) !== expectedVersion) throw new CatalogError("价格版本冲突，请刷新并比较当前方案", 409);
  return saveCatalogPrice({ catalogModelId, capability, specKey, expectedVersion, rates: scheme.rates }, false);
}

export async function assertLegacyPriceWritable(
  provider: string,
  model: string,
  client: Prisma.TransactionClient = prisma,
) {
  const bound = await client.providerModel.findFirst({
    where: {
      modelId: model,
      catalogModelId: { not: null },
      channel: { providerKey: provider },
    },
    select: { id: true },
  });
  if (bound && !await client.providerModel.findFirst({
    where: { modelId: model, catalogModelId: null, selected: true, channel: { providerKey: provider } },
    select: { id: true },
  }))
    throw new CatalogError(
      "该模型已绑定统一目录，请使用统一模型价格入口修改",
      409,
    );
}
