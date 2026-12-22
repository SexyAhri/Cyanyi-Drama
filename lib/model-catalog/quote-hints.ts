import { formatAmount } from "@/lib/billing/display";
import { groupCaption, type ChannelGroupInfo } from "@/lib/channel-groups/contract";

export type PriceHint = { unit: string; min: string; max: string };
export type ModelQuoteHints = Record<string, PriceHint[]>;
export type QuotedModel = {
  type?: string; channelName?: string; channelGroup?: ChannelGroupInfo; priceHints?: ModelQuoteHints;
};

const units: Record<string, [string, string]> = {
  request: ["次", "request"], image: ["张", "image"], second: ["秒", "s"], minute: ["分钟", "min"],
  "1m_character": ["百万字符", "M chars"], "1k_character": ["千字符", "K chars"], character: ["字符", "char"],
};

function numberRange(rate: PriceHint) {
  const min = formatAmount(rate.min);
  const max = formatAmount(rate.max);
  return min === max ? "¥" + min : "¥" + min + "–" + max;
}

export function modelQuoteHint(model: QuotedModel, en = false, capability?: string) {
  if (!model.priceHints) return "";
  const kind = capability ?? (model.type === "llm" ? "text" : model.type);
  const rates = kind && model.priceHints[kind];
  if (!rates || rates.length === 0) return en ? "No active price" : "暂无可用价格";
  const input = rates.find(rate => rate.unit === "1m_input_tokens");
  const output = rates.find(rate => rate.unit === "1m_output_tokens");
  if (input && output) return en
    ? `In ${numberRange(input)} · out ${numberRange(output)} / 1M tokens`
    : `输入 ${numberRange(input)} · 输出 ${numberRange(output)} / 百万 Token`;
  return rates.map(rate => numberRange(rate) + "/" + (units[rate.unit]?.[en ? 1 : 0] ?? rate.unit)).join(" · ");
}

export function modelRouteHint(model: QuotedModel, en = false) {
  return [model.channelName, model.channelGroup && groupCaption(model.channelGroup, en)].filter(Boolean).join(" · ");
}

export function modelOptionHint(model: QuotedModel, en = false, capability?: string) {
  return [modelRouteHint(model, en), modelQuoteHint(model, en, capability)].filter(Boolean).join(" · ");
}
