import { Prisma } from "@prisma/client";
import {
  disableModelPricePlan,
  saveModelPricePlan,
} from "@/lib/billing/service";
import {
  AdminRequiredError,
  attachSessionCookie,
  ensureAnonymousUser,
  requireAdmin,
} from "@/lib/server/auth";
import { CatalogError } from "@/lib/model-catalog/contract";
import { assertLegacyPriceWritable, disableCatalogPrice, saveCatalogPrice } from "@/lib/model-catalog/service";
import { billingTransaction } from "@/lib/billing/transaction";
import { listConfiguredPrices } from "@/lib/model-catalog/binding-prices";
import { savePriceMultiplier } from "@/lib/billing/price-multiplier";
import { BillingError } from "@/lib/billing/errors";

export async function GET(request?: Request) {
  const { user, sessionId } = await ensureAnonymousUser();
  const headers = { "Cache-Control": "private, no-store" };
  try {
    const payload = request && new URL(request.url).searchParams.get("purpose") === "use"
      ? await listConfiguredPrices(user, true) : await listConfiguredPrices(user);
    return attachSessionCookie(Response.json(payload, { headers }), sessionId);
  } catch (error) {
    const code = error instanceof Prisma.PrismaClientKnownRequestError ? error.code : undefined;
    const missingSchema = code === "P2021" || code === "P2022";
    console.error("Failed to load configured model prices", code ?? error);
    const message = missingSchema && user.role === "ADMIN" && !user.anonymous
      ? "模型价格所需的数据库结构不完整，请先执行数据库迁移再重试。"
      : "模型价格暂时无法加载，请稍后重试。";
    return attachSessionCookie(Response.json({ message }, { status: missingSchema ? 503 : 500, headers }), sessionId);
  }
}

export async function PATCH(request: Request) {
  try { await requireAdmin(); } catch (error) { return priceAdminError(error); }
  try {
    const body = await request.json().catch(() => null);
    return Response.json({ multiplier: await savePriceMultiplier(body?.multiplier) });
  } catch (error) {
    if (error instanceof BillingError) return Response.json({ message: error.message }, { status: error.status });
    return Response.json({ message: "保存倍率失败，请稍后再试" }, { status: 500 });
  }
}

export async function PUT(request: Request) {
  try {
    await requireAdmin();
  } catch (error) {
    return priceAdminError(error);
  }
  const sessionId = null;
  const rawBody: unknown = await request.json().catch(() => null);
  if (!rawBody || typeof rawBody !== "object" || Array.isArray(rawBody))
    return Response.json({ message: "价格方案格式无效" }, { status: 400 });
  const body = rawBody as Record<string, unknown>;
  try {
    if (body.catalogModelId !== undefined) {
      const scheme = await saveCatalogPrice(body);
      const prices = scheme.rates.map(rate => ({
        id: scheme.schemeId + ":" + rate.unit, provider: "catalog", model: scheme.model, ...rate, active: scheme.active,
        catalogModelId: scheme.catalogModelId, priceVersion: scheme.version, capability: scheme.capability, specKey: scheme.specKey,
      }));
      return Response.json({ ...scheme, prices });
    }
    const rates = body.rates ?? [{ unit: body.unit, unitPrice: body.unitPrice }];
    if (!Array.isArray(rates) || rates.length > 4 || rates.some(rate => !rate || typeof rate !== "object" || typeof rate.unit !== "string" || !["string", "number"].includes(typeof rate.unitPrice)))
      return Response.json({ message: "价格方案格式无效" }, { status: 400 });
    const prices = await saveModelPricePlan({
      provider: typeof body.provider === "string" ? body.provider : "",
      model: typeof body.model === "string" ? body.model : "",
      capability: typeof body.capability === "string" ? body.capability : "",
      ...(body.specKey === undefined ? {} : { specKey: body.specKey }),
      rates: rates as Array<{ unit: string; unitPrice: string | number }>,
    });
    return attachSessionCookie(Response.json({ prices, price: prices[0] }), sessionId);
  } catch (error) {
    const status = error instanceof BillingError || error instanceof CatalogError ? error.status : 500;
    return attachSessionCookie(
      Response.json(
        { message: error instanceof Error ? error.message : String(error) },
        { status },
      ),
      sessionId,
    );
  }
}

export async function DELETE(request: Request) {
  try {
    await requireAdmin();
  } catch (error) {
    return priceAdminError(error);
  }
  const params = new URL(request.url).searchParams;
  const capability = params.get("capability")?.trim() ?? "";
  const spec = params.get("specKey") ?? "default";
  try {
    if (params.has("catalogModelId")) {
      if (!params.get("expectedVersion")?.trim()) throw new CatalogError("停用价格必须提供预期版本");
      const expectedVersion = Number(params.get("expectedVersion"));
      return Response.json(await disableCatalogPrice(params.get("catalogModelId")!, capability, spec, expectedVersion));
    }
    const provider = params.get("provider")?.trim();
    const model = params.get("model")?.trim();
    if (provider && model && capability) {
      await disableModelPricePlan(provider, model, capability, spec);
      return Response.json({ ok: true });
    }
    const id = params.get("id")?.trim();
    if (!id) return Response.json({ message: "价格 ID 不能为空" }, { status: 400 });
    return await billingTransaction(async tx => {
      const entry = await tx.modelPrice.findUnique({ where: { id } });
      if (!entry) return Response.json({ message: "价格不存在" }, { status: 404 });
      await assertLegacyPriceWritable(entry.provider, entry.model, tx);
      const { provider, model, capability, specKey } = entry;
      await tx.modelPrice.updateMany({ where: { provider, model, capability, specKey }, data: { active: false } });
      return Response.json({ ok: true });
    });
  } catch (error) {
    return Response.json({ message: error instanceof Error ? error.message : "价格不可修改" },
      { status: error instanceof BillingError || error instanceof CatalogError ? error.status : 500 });
  }
}

function priceAdminError(error: unknown) {
  return Response.json(
    { message: "仅管理员可以管理模型价格" },
    { status: error instanceof AdminRequiredError ? 403 : 500 },
  );
}
