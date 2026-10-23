import { CAPABILITY_BILLING_UNITS, validatePricePlan, type ModelPriceEntry, type PriceRate } from "@/lib/billing/pricing-contract";
import type { CatalogModelOption } from "./model-catalog-page";

export type PriceChannel = { id: string; name: string; providerKey: string; models?: Array<{ id: string; modelId?: string; name: string; type?: string; selected?: boolean; catalogModelId?: string | null; catalogModel?: { key: string; name: string } | null }> };
export type ModelPricePlan = { key: string; provider: string; model: string; capability: string; label: string; channel: string; prices: ModelPriceEntry[]; legacy: boolean; catalogModelId?: string; priceVersion?: number; specKey?: string };
export type PriceDraft = { mode: string; values: Record<string, string> };

export const priceUnitLabels: Record<string, string> = {
  request: "次请求", image: "张", second: "秒", minute: "分钟", character: "字符", "1k_character": "千字符", "1m_character": "百万字符",
  "1m_input_tokens": "百万输入 Token", "1m_output_tokens": "百万输出 Token", "1m_cached_input_tokens": "百万缓存读取 Token", "1m_cache_write_tokens": "百万缓存写入 Token",
};
export const capabilityLabels: Record<string, string> = { text: "文本", image: "图片", video: "视频", audio: "音频", lipsync: "口型同步", voicedesign: "声音设计" };

export function modelPricePlans(channels: PriceChannel[], prices: ModelPriceEntry[], catalogModels: CatalogModelOption[] = []): ModelPricePlan[] {
  const plans = new Map<string, ModelPricePlan>();
  const keyFor = (provider: string, model: string, capability: string, spec = "default") => JSON.stringify([provider, model, capability, spec]);
  for (const model of catalogModels) for (const capability of model.capabilities) {
    const specs = new Set(["default", ...model.priceSchemes?.filter(value => value.capability === capability).map(value => value.specKey) ?? []]);
    const channel = channels.filter(channel => channel.models?.some(binding => binding.catalogModelId === model.id && binding.selected !== false)).map(channel => channel.name).join(" / ");
    for (const specKey of specs) {
      const scheme = model.priceSchemes?.find(value => value.capability === capability && value.specKey === specKey);
      const key = keyFor("catalog", model.id, capability, specKey);
      plans.set(key, { key, provider: "catalog", model: model.key, capability, label: model.name, channel, prices: [], legacy: false,
        catalogModelId: model.id, priceVersion: scheme?.version ?? 0, specKey });
    }
  }
  for (const channel of channels) for (const model of channel.models ?? []) {
    if (model.selected === false) continue;
    const capability = model.type === "llm" ? "text" : model.type ?? "image";
    if (!CAPABILITY_BILLING_UNITS[capability]) continue;
    const id = model.modelId || model.id, key = keyFor(model.catalogModelId ? "catalog" : channel.providerKey, model.catalogModelId || id, capability);
    const existing = plans.get(key);
    if (existing) { if (!existing.catalogModelId) existing.channel = [existing.channel, channel.name].filter(Boolean).join(" / "); continue; }
    const suffix = " · " + channel.name;
    plans.set(key, { key, provider: model.catalogModelId ? "catalog" : channel.providerKey, model: model.catalogModel?.key ?? id, capability, label: model.catalogModel?.name ?? (model.name.endsWith(suffix) ? model.name.slice(0, -suffix.length) : model.name), channel: channel.name, prices: [], legacy: false,
      ...(model.catalogModelId ? { catalogModelId: model.catalogModelId, priceVersion: 0, specKey: "default" } : {}) });
  }
  for (const price of prices) {
    if (!price.catalogModelId && channels.some(channel => channel.providerKey === price.provider && channel.models?.some(model => model.catalogModelId && (model.modelId || model.id) === price.model))) continue;
    const key = keyFor(price.catalogModelId ? "catalog" : price.provider, price.catalogModelId || price.model, price.capability, price.specKey);
    const base = plans.get(keyFor("catalog", price.catalogModelId ?? "", price.capability));
    const plan: ModelPricePlan = plans.get(key) ?? { key, provider: price.provider, model: price.model, capability: price.capability, label: base?.label ?? price.model, channel: base?.channel ?? price.provider, prices: [], legacy: false };
    if (price.catalogModelId) { plan.catalogModelId = price.catalogModelId; plan.priceVersion = price.priceVersion; plan.specKey = price.specKey; }
    if (price.active) plan.prices.push(price);
    if (price.active || price.catalogModelId) plans.set(key, plan);
  }
  for (const plan of plans.values()) {
    if (!plan.prices.length) continue;
    try { validatePricePlan(plan.capability, plan.prices); } catch { plan.legacy = true; }
  }
  return [...plans.values()];
}

export function draftForPlan(plan: ModelPricePlan): PriceDraft {
  const token = plan.capability === "text" && (plan.legacy || !plan.prices.length || plan.prices.some(p => p.unit.startsWith("1m_")));
  const mode = token ? "tokens" : plan.prices[0]?.unit ?? (plan.capability === "image" ? "image" : ["video", "lipsync"].includes(plan.capability) ? "second" : plan.capability === "audio" ? "minute" : "request");
  return { mode, values: Object.fromEntries((plan.legacy ? [] : plan.prices).map(p => [p.unit, p.unitPrice])) };
}

export function draftRates(draft: PriceDraft): PriceRate[] {
  const units = draft.mode === "tokens" ? ["1m_input_tokens", "1m_output_tokens", "1m_cached_input_tokens", ...(draft.values["1m_cache_write_tokens"]?.trim() ? ["1m_cache_write_tokens"] : [])] : [draft.mode];
  return units.map(unit => ({ unit, unitPrice: draft.values[unit]?.trim() ?? "" }));
}

export function pricePlanSummary(plan: ModelPricePlan) {
  if (!plan.prices.length) return "未配置";
  return [...plan.prices].sort((a, b) => (CAPABILITY_BILLING_UNITS[plan.capability]?.indexOf(a.unit) ?? 0) - (CAPABILITY_BILLING_UNITS[plan.capability]?.indexOf(b.unit) ?? 0))
    .map(price => `${price.unit === "1m_input_tokens" ? "输入 " : price.unit === "1m_output_tokens" ? "输出 " : price.unit === "1m_cached_input_tokens" ? "缓存读取 " : price.unit === "1m_cache_write_tokens" ? "缓存写入 " : ""}¥${price.unitPrice}${price.unit.includes("tokens") ? "/M" : `/${priceUnitLabels[price.unit] ?? price.unit}`}`).join(" · ");
}
