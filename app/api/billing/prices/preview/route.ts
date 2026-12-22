import { z } from "zod";
import { AdminRequiredError, requireAdmin } from "@/lib/server/auth";
import { CatalogError } from "@/lib/model-catalog/contract";
import { parseCatalogPrice } from "@/lib/model-catalog/service";
import { priceUsage } from "@/lib/billing/pricing";
import { getPriceMultiplier, scaledRates } from "@/lib/billing/price-multiplier";

const usageSchema = z.object({ inputTokens: z.number().int().nonnegative(), outputTokens: z.number().int().nonnegative(), cachedInputTokens: z.number().int().nonnegative(), cacheWriteTokens: z.number().int().nonnegative().optional() }).strict();

export async function POST(request: Request) {
  try {
    await requireAdmin();
    const body = await request.json();
    const usage = usageSchema.parse(body.usage);
    // The same decimal precision, units and exclusive pricing contract as saving and billing.
    const plan = parseCatalogPrice({ catalogModelId: "preview", capability: "text", expectedVersion: 0, rates: body.rates });
    const result = priceUsage(scaledRates(plan.rates, await getPriceMultiplier()), usage);
    return Response.json({ amount: result.amount.toFixed(6), components: result.components });
  } catch (error) {
    const status = error instanceof AdminRequiredError ? 403 : error instanceof CatalogError ? error.status : 400;
    return Response.json({ message: error instanceof Error ? error.message : "价格或用量无效" }, { status });
  }
}
