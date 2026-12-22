import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/server/prisma";
import { BillingError } from "./errors";
import type { PriceRate } from "./pricing-contract";

export function parsePriceMultiplier(raw: unknown) {
  const value = typeof raw === "string" ? raw.trim() : typeof raw === "number" ? String(raw) : "";
  if (!/^(?:\d{1,4}(?:\.\d{1,6})?|\.\d{1,6})$/.test(value) || Number(value) > 1000)
    throw new BillingError("倍率须在 0 到 1000 之间，最多 6 位小数");
  return new Prisma.Decimal(value);
}

export async function getPriceMultiplier(client: Prisma.TransactionClient = prisma) {
  const settings = await client.modelPricingSettings.findUnique({ where: { id: "global" }, select: { multiplier: true } });
  return settings?.multiplier ?? new Prisma.Decimal(1);
}

export async function savePriceMultiplier(raw: unknown) {
  const multiplier = parsePriceMultiplier(raw);
  const settings = await prisma.modelPricingSettings.upsert({
    where: { id: "global" }, create: { id: "global", multiplier }, update: { multiplier },
    select: { multiplier: true },
  });
  return settings.multiplier.toFixed();
}

/** Multiply only when preparing a fresh quote or snapshot. Round at task settlement. */
export function scaledRates(rates: PriceRate[], multiplier: Prisma.Decimal) {
  return rates.map(({ unit, unitPrice }) => ({ unit, unitPrice: multiplier.mul(unitPrice).toFixed() }));
}
