import { z } from "zod";
import { AdminRequiredError, requireAdmin } from "@/lib/server/auth";
import { CatalogError } from "@/lib/model-catalog/contract";
import { parseCatalogPrice } from "@/lib/model-catalog/service";
import { priceUsage } from "@/lib/billing/pricing";
import { getPriceMultiplier, scaledRates } from "@/lib/billing/price-multiplier";
import { prisma } from "@/lib/server/prisma";

const usageSchema = z.object({ inputTokens: z.number().int().nonnegative(), outputTokens: z.number().int().nonnegative(), cachedInputTokens: z.number().int().nonnegative(), cacheWriteTokens: z.number().int().nonnegative().optional() }).strict();

export async function POST(request: Request) {
  try {
    await requireAdmin();
    const body = await request.json();
    const usage = usageSchema.parse(body.usage);
    // The same decimal precision, units and exclusive pricing contract as saving and billing.
    const plan = parseCatalogPrice({ catalogModelId: "preview", capability: "text", expectedVersion: 0, rates: body.rates });
    const groupId = z.string().trim().min(1).nullish().parse(body.groupId);
    const group = groupId ? await prisma.channelGroup.findUnique({ where: { id: groupId }, select: { multiplier: true } }) : null;
    if (groupId && !group) throw new CatalogError("渠道分组已变化，请刷新后重新试算。", 409);
    const result = priceUsage(scaledRates(plan.rates, await getPriceMultiplier(), group?.multiplier.toFixed()), usage);
    return Response.json({ amount: result.amount.toFixed(6), components: result.components });
  } catch (error) {
    const status = error instanceof AdminRequiredError ? 403 : error instanceof CatalogError ? error.status : 400;
    return Response.json({ message: error instanceof Error ? error.message : "价格或用量无效" }, { status });
  }
}
