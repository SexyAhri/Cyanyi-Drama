import type { ModelPriceEntry } from "@/lib/billing/pricing-contract";
import type { CatalogModelOption } from "./model-catalog-page";
import type { PriceChannel } from "./model-price-plan";

export type BillingUser = { id: string; displayName: string; email: string | null };
type Balance = {
  id: string;
  balance: string;
  frozenAmount: string;
  totalSpent: string;
  updatedAt: string;
  user: BillingUser;
};
type Transaction = {
  id: string;
  type: string;
  amount: string;
  balanceAfter: string;
  description: string | null;
  taskType: string | null;
  billingMeta?: string | null;
  createdAt: string;
  user: BillingUser;
};

async function getBillingData(url: string, label: string, signal: AbortSignal) {
  const failure = label + "加载失败，请稍后重试。";
  const response = await fetch(url, { cache: "no-store", signal }).catch(() => {
    throw new Error(failure);
  });
  const body = await response.json().catch(() => null);
  if (!response.ok || !body) {
    throw new Error(typeof body?.message === "string" && body.message ? body.message : failure);
  }
  return body as Record<string, unknown>;
}

export async function loadModelPricing(signal: AbortSignal) {
  const [pricing, channels, catalog] = await Promise.all([
    getBillingData("/api/billing/prices", "模型价格", signal),
    getBillingData("/api/channels", "模型渠道", signal),
    getBillingData("/api/model-catalog", "模型目录", signal),
  ]);
  if (!Array.isArray(pricing.prices) || typeof pricing.multiplier !== "string"
    || !Array.isArray(channels.channels) || !Array.isArray(catalog.models)) {
    throw new Error("模型价格数据不完整，请刷新后重试。");
  }
  return {
    prices: pricing.prices as ModelPriceEntry[],
    multiplier: pricing.multiplier,
    channels: channels.channels as PriceChannel[],
    catalogModels: catalog.models as CatalogModelOption[],
  };
}

export async function loadBillingAccounts(signal: AbortSignal) {
  const billing = await getBillingData("/api/admin/billing", "余额与流水", signal);
  if (!Array.isArray(billing.balances) || !Array.isArray(billing.transactions) || !Array.isArray(billing.users)) {
    throw new Error("余额与流水数据不完整，请刷新后重试。");
  }
  return {
    balances: billing.balances as Balance[],
    transactions: billing.transactions as Transaction[],
    users: billing.users as BillingUser[],
  };
}
