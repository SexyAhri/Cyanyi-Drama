import { formatAmount } from "@/lib/billing/display";
import { CAPABILITY_BILLING_UNITS, validatePricePlan, type ModelPriceEntry, type PriceRate } from "@/lib/billing/pricing-contract";
import { defaultChannelGroup, type ChannelGroupInfo } from "@/lib/channel-groups/contract";
import type { CatalogModelOption } from "./model-catalog-page";

export type PriceChannel = {
  id: string; name: string; providerKey: string; group?: ChannelGroupInfo; enabled?: boolean;
  models?: Array<{
    id: string; modelId?: string; name: string; type?: string; selected?: boolean;
    capabilities?: { modalities?: string[] };
    catalogModelId?: string | null; catalogModel?: { key: string; name: string } | null;
  }>;
};
export type ModelPricePlan = {
  /** family shares one base price. group is a single channel group's effective price. */
  family: string; channelGroup: ChannelGroupInfo; available: boolean;
  key: string; group: string; provider: string; model: string; capability: string; label: string; channel: string;
  prices: ModelPriceEntry[]; legacy: boolean; disabled: boolean; catalogModelId?: string; priceVersion?: number; specKey: string;
};
export type PriceDraft = { mode: string; values: Record<string, string> };

export const priceUnitLabels: Record<string, string> = {
  request: "次请求", image: "张", second: "秒", minute: "分钟", character: "字符", "1k_character": "千字符", "1m_character": "百万字符",
  "1m_input_tokens": "百万输入 Token", "1m_output_tokens": "百万输出 Token", "1m_cached_input_tokens": "百万缓存读取 Token", "1m_cache_write_tokens": "百万缓存写入 Token",
};
export const capabilityLabels: Record<string, string> = { text: "文本", image: "图片", video: "视频", audio: "音频", lipsync: "口型同步", voicedesign: "声音设计" };

export function modelPricePlans(channels: PriceChannel[], prices: ModelPriceEntry[], catalogModels: CatalogModelOption[] = []): ModelPricePlan[] {
  const catalog = new Map(catalogModels.map(model => [model.id, model]));
  const groups = new Map<string, { plan: ModelPricePlan; channels: Set<string>; specs: Map<string, ModelPriceEntry[]> }>();
  const familyKey = (provider: string, model: string, capability: string, catalogId?: string | null) =>
    JSON.stringify(catalogId ? [catalogId, capability] : [provider, model, capability]);

  // Only selected bindings create rows. Catalog metadata and saved prices can outlive a channel.
  for (const channel of channels) for (const binding of channel.models ?? []) {
    if (binding.selected === false) continue;
    const id = binding.modelId || binding.id;
    const canonical = binding.catalogModelId ? catalog.get(binding.catalogModelId) : undefined;
    const primary = binding.type === "llm" ? "text" : binding.type;
    const modalities = binding.capabilities?.modalities ?? [];
    for (const capability of new Set([primary, ...modalities])) {
      if (!capability || !Object.hasOwn(CAPABILITY_BILLING_UNITS, capability) || (canonical && !canonical.capabilities.includes(capability))) continue;
      const family = familyKey(channel.providerKey, id, capability, binding.catalogModelId);
      const channelGroup = channel.group ?? defaultChannelGroup;
      const group = JSON.stringify([family, channelGroup.id]);
      const available = channel.enabled !== false && channelGroup.enabled && canonical?.enabled !== false;
      const existing = groups.get(group);
      if (existing) { existing.channels.add(channel.name); existing.plan.available ||= available; continue; }
      const suffix = " · " + channel.name;
      const model = canonical ?? binding.catalogModel;
      const plan = {
        key: group, group, family, channelGroup, available, provider: binding.catalogModelId ? "catalog" : channel.providerKey, model: model?.key ?? id, capability,
        label: model?.name ?? (binding.name.endsWith(suffix) ? binding.name.slice(0, -suffix.length) : binding.name),
        channel: channel.name, prices: [], legacy: false, disabled: false, specKey: "default",
        ...(binding.catalogModelId ? { catalogModelId: binding.catalogModelId, priceVersion: 0 } : {}),
      };
      groups.set(group, { plan, channels: new Set([channel.name]), specs: new Map([["default", []]]) });
    }
  }
  for (const price of prices) {
    const family = familyKey(price.provider, price.model, price.capability, price.catalogModelId);
    const group = groups.get(JSON.stringify([family, price.channelGroup?.id ?? null]));
    if (!group) continue;
    if (price.channelGroup) group.plan.channelGroup = price.channelGroup;
    const spec = price.specKey ?? "default";
    const entries = group.specs.get(spec) ?? [];
    entries.push(price);
    group.specs.set(spec, entries);
  }

  const plans: ModelPricePlan[] = [];
  for (const { plan, channels, specs } of groups.values()) for (const [specKey, entries] of specs) {
    const active = entries.filter(entry => entry.active);
    const disabled = entries.length > 0 && !active.length;
    const rates = disabled ? entries : active;
    let legacy = false;
    if (rates.length) {
      try { validatePricePlan(plan.capability, rates); } catch { legacy = true; }
    }
    plans.push({
      ...plan, specKey, key: JSON.stringify([plan.group, specKey]), channel: [...channels].join(" / "),
      prices: rates, disabled, legacy, priceVersion: rates[0]?.priceVersion ?? plan.priceVersion,
    });
  }
  return plans;
}

type Rate = { unit: string; unitPrice: string; baseUnitPrice?: string };
export function draftForRates(capability: string, rates: Rate[]): PriceDraft {
  const token = capability === "text" && (!rates.length || rates.some(rate => rate.unit.startsWith("1m_")));
  const mode = token ? "tokens" : rates[0]?.unit ?? (capability === "image" ? "image" : ["video", "lipsync"].includes(capability) ? "second" : capability === "audio" ? "minute" : "request");
  return { mode, values: Object.fromEntries(rates.map(rate => [rate.unit, rate.baseUnitPrice ?? rate.unitPrice])) };
}

export function draftForPlan(plan: ModelPricePlan): PriceDraft {
  return draftForRates(plan.capability, plan.legacy ? [] : plan.prices);
}

export function draftRates(draft: PriceDraft): PriceRate[] {
  const units = draft.mode === "tokens" ? ["1m_input_tokens", "1m_output_tokens", "1m_cached_input_tokens", ...(draft.values["1m_cache_write_tokens"]?.trim() ? ["1m_cache_write_tokens"] : [])] : [draft.mode];
  return units.map(unit => ({ unit, unitPrice: draft.values[unit]?.trim() ?? "" }));
}

export function pricePlanSummary(plan: ModelPricePlan, base = false) {
  if (plan.disabled && !base) return "已停用";
  return rateSummary(plan.capability, plan.prices, base);
}

const tokenLabels: Record<string, string> = {
  "1m_input_tokens": "输入 ", "1m_output_tokens": "输出 ", "1m_cached_input_tokens": "缓存读取 ", "1m_cache_write_tokens": "缓存写入 ",
};
export function rateSummary(capability: string, rates: Rate[], base = false) {
  if (!rates.length) return "未配置";
  const units = CAPABILITY_BILLING_UNITS[capability];
  return [...rates].sort((a, b) => units.indexOf(a.unit) - units.indexOf(b.unit))
    .map(rate => (tokenLabels[rate.unit] ?? "") + "¥" + formatAmount(base ? rate.baseUnitPrice ?? rate.unitPrice : rate.unitPrice) + "/" + (rate.unit.includes("tokens") ? "M" : priceUnitLabels[rate.unit] ?? rate.unit)).join(" · ");
}
