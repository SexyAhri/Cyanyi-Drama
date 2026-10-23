import {
  BillingError,
  listModelPrices,
  saveModelPricePlan,
} from "@/lib/billing/service";
import {
  AdminRequiredError,
  attachSessionCookie,
  ensureAnonymousUser,
  requireAdmin,
} from "@/lib/server/auth";
import { CatalogError } from "@/lib/model-catalog/contract";
import { assertLegacyPriceWritable, listCatalogPriceEntries, saveCatalogPrice } from "@/lib/model-catalog/service";
import { billingTransaction } from "@/lib/billing/transaction";

export async function GET() {
  const { sessionId } = await ensureAnonymousUser();
  const prices = [...await listModelPrices(), ...await listCatalogPriceEntries()];
  return attachSessionCookie(Response.json({ prices }), sessionId);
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
      return Response.json({ ...scheme, prices: (await listCatalogPriceEntries()).filter(price => price.catalogModelId === scheme.catalogModelId && price.capability === scheme.capability && price.specKey === scheme.specKey) });
    }
    const rates = body.rates ?? [{ unit: body.unit, unitPrice: body.unitPrice }];
    if (!Array.isArray(rates) || rates.length > 4 || rates.some(rate => !rate || typeof rate !== "object" || typeof rate.unit !== "string" || !["string", "number"].includes(typeof rate.unitPrice)))
      return Response.json({ message: "价格方案格式无效" }, { status: 400 });
    const prices = await saveModelPricePlan({
      provider: typeof body.provider === "string" ? body.provider : "",
      model: typeof body.model === "string" ? body.model : "",
      capability: typeof body.capability === "string" ? body.capability : "",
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
  if (params.has("catalogModelId")) {
    try {
      const catalogModelId = params.get("catalogModelId")!;
      const capability = params.get("capability") ?? "";
      const entries = (await listCatalogPriceEntries()).filter(price => price.catalogModelId === catalogModelId && price.capability === capability && price.specKey === (params.get("specKey") ?? "default"));
      if (!entries.length) throw new CatalogError("模型尚未配置价格", 404);
      const expectedVersion = Number(params.get("expectedVersion"));
      if (!params.has("expectedVersion")) throw new CatalogError("停用价格必须提供预期版本");
      return Response.json(await saveCatalogPrice({ catalogModelId, capability, specKey: params.get("specKey") ?? "default", expectedVersion,
        rates: entries.map(({ unit, unitPrice }) => ({ unit, unitPrice })) }, false));
    } catch (error) { return Response.json({ message: error instanceof Error ? error.message : "停用失败" }, { status: error instanceof CatalogError ? error.status : 500 }); }
  }
  const provider = params.get("provider")?.trim();
  const model = params.get("model")?.trim();
  const capability = params.get("capability")?.trim();
  try {
  return await billingTransaction(async tx => {
  if (provider && model && capability) {
    await assertLegacyPriceWritable(provider, model, tx);
    await tx.modelPrice.updateMany({ where: { provider, model, capability }, data: { active: false } });
    return Response.json({ ok: true });
  }
  const id = params.get("id")?.trim();
  if (!id) return Response.json({ message: "价格 ID 不能为空" }, { status: 400 });
  const entry = await tx.modelPrice.findUnique({ where: { id } });
  if (entry) {
    await assertLegacyPriceWritable(entry.provider, entry.model, tx);
  }
  await tx.modelPrice.updateMany({ where: { id }, data: { active: false } });
  return Response.json({ ok: true });
  });
  } catch (error) { return Response.json({ message: error instanceof Error ? error.message : "价格不可修改" }, { status: error instanceof CatalogError ? error.status : 500 }); }
}

function priceAdminError(error: unknown) {
  return Response.json(
    { message: "仅管理员可以管理模型价格" },
    { status: error instanceof AdminRequiredError ? 403 : 500 },
  );
}
