"use client";

import { formatAmount } from "@/lib/billing/display";
import { useEffect, useState } from "react";
import type { ModelPriceEntry } from "@/lib/billing/pricing-contract";
import { modelRouteHint } from "@/lib/model-catalog/quote-hints";
import { getStudioModelName } from "../components/model-select";
import { loadStudioPricing } from "../api";
import type { StudioModelOption, StudioLocale } from "../types";

export function textModelPrice(model: StudioModelOption, prices: ModelPriceEntry[], locale: StudioLocale) {
  const en = locale === "en";
  const rates = prices.filter(row => row.active && row.capability === "text" && (row.specKey ?? "default") === "default" &&
    (row.channelIds ? row.channelIds.includes(model.channelId) : (row.channelGroup?.id ?? null) === (model.channelGroup?.id ?? null)) &&
    (model.catalogModelId
      ? row.catalogModelId === model.catalogModelId
      : !row.catalogModelId && row.provider === model.providerKey && row.model === model.modelId));
  const fixed = rates.find(row => row.unit === "request");
  if (fixed) return "¥" + formatAmount(fixed.unitPrice) + (en ? " per request" : " / 次请求");
  const input = rates.find(row => row.unit === "1m_input_tokens");
  const output = rates.find(row => row.unit === "1m_output_tokens");
  if (!input || !output) return en ? "Price unavailable" : "暂时无法获取单价";
  return en
    ? "Per million tokens · input ¥" + formatAmount(input.unitPrice) + " · output ¥" + formatAmount(output.unitPrice)
    : "每百万 Token · 输入 ¥" + formatAmount(input.unitPrice) + " · 输出 ¥" + formatAmount(output.unitPrice);
}

export function ReplanPrice({ model, locale, review }: {
  model: StudioModelOption; locale: StudioLocale; review: boolean;
}) {
  const [prices, setPrices] = useState<ModelPriceEntry[]>();
  const en = locale === "en";
  useEffect(() => {
    const controller = new AbortController();
    loadStudioPricing(controller.signal).then(result => {
      if (!controller.signal.aborted) setPrices(result.prices);
    }).catch(() => {
      if (!controller.signal.aborted) setPrices([]);
    });
    return () => controller.abort();
  }, [model.channelId, model.catalogModelId, model.modelId]);
  return (
    <span className="block space-y-1">
      <span className="block font-medium text-foreground">{getStudioModelName(model)} · {modelRouteHint(model, en)}</span>
      <span className="block" aria-live="polite">
        {prices ? textModelPrice(model, prices, locale) : en ? "Loading price…" : "正在读取单价…"}
      </span>
      <span className="block">
        {review && (en ? "Extra AI review enabled. " : "已开启追加 AI 审核。")}
        {en ? "Replanning may use multiple requests. The total depends on usage."
          : "重新拆镜可能多次调用模型，费用按实际用量结算。"}
      </span>
    </span>
  );
}
