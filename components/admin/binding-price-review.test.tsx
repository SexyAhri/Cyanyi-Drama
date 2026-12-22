import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { priceUsage } from "@/lib/billing/pricing";
import { defaultChannelGroup } from "@/lib/channel-groups/contract";
import type { BindingPreview, BindingScheme } from "@/lib/model-catalog/binding-contract";
import { BindingPriceReview, compareSchemes, priceImpact } from "./binding-price-review";

function plan(prices: string[], active = true): BindingScheme {
  const units = ["1m_input_tokens", "1m_output_tokens", "1m_cached_input_tokens", "1m_cache_write_tokens"];
  return {
    capability: "text", specKey: "default", active, preset: false,
    rates: prices.map((unitPrice, index) => ({ unit: units[index], unitPrice })),
  };
}

const channel = plan(["56", "5.6", "0.56"]);
const catalog = { ...plan(["56", "280", "2.8", "70"]), preset: true };
const choice = {
  id: "one", channelId: "c1", channelName: "Main", group: defaultChannelGroup, enabled: true, selected: true,
  upstream: "source", capabilities: ["text"], catalogModelId: null, bindingVersion: 0, prices: [channel], canCopy: true,
};
const preview: BindingPreview = {
  revision: "draft", target: { key: "target", name: "Target", enabled: true, capabilities: ["text"] },
  globalMultiplier: "2", catalog: [catalog], channels: [choice],
};
const render = (data: BindingPreview, copyFrom?: string | null, unbind = false) =>
  renderToStaticMarkup(createElement(BindingPriceReview, { preview: data, copyFrom, unbind, onCopyFrom: () => {} }));

describe("reviewing channel prices before changing bindings", () => {
  it("compares effective amounts before a decision and keeps the original bases visible", () => {
    const html = render(preview);
    for (const value of ["¥11.20", "¥560.00", "基价 ¥5.60", "基价 ¥280.00", "现价的 50 倍", "现价的 5 倍", "按输入价", "上调 25%"])
      expect(html).toContain(value);
    expect(render(preview, "one")).not.toContain("现价的 50 倍");
    expect(render(preview, null)).toContain("现价的 50 倍");
  });

  it("follows the actual input-rate fallback for cache writes in either direction", () => {
    const usage = { inputTokens: 1_000_000, outputTokens: 0, cacheWriteTokens: 1_000_000 };
    const [before, after] = [channel, catalog].map(row => priceUsage(row.rates, usage).amount.toFixed());
    expect(compareSchemes([channel], [catalog]).at(-1)).toMatchObject({
      current: { amount: before, usesInput: true }, target: { amount: after },
    });
    const html = render({ ...preview, channels: [{ ...choice, canCopy: false }] }, null, true);
    expect(html).toContain("解绑后");
    expect(html).toContain("下调 98%");
    expect(html).toContain("按输入价");
    expect(html).not.toContain("沿用原渠道基价");
  });

  it("applies each destination group's multiplier when copying a base across channels", () => {
    const second = { ...choice, id: "two", channelId: "c2", channelName: "Sale", prices: [catalog],
      group: { ...defaultChannelGroup, id: "discount", name: "Discount", multiplier: "0.8" } };
    const html = render({ ...preview, channels: [choice, second] }, "one");
    for (const amount of ["¥11.20", "¥448.00", "¥8.96"]) expect(html).toContain(amount);
    expect(html).not.toContain("¥560.00");
  });

  it("distinguishes free, missing and disabled rates, even under a zero multiplier", () => {
    const free = plan(["0", "0", "0"]);
    expect(priceImpact(compareSchemes([free], [channel])[0])).toBe("免费转收费");
    expect(priceImpact(compareSchemes([channel], [free])[0])).toBe("改为免费");
    expect(priceImpact(compareSchemes([free], [channel], "2", "0")[0])).toBe("");
    expect(render({ ...preview, globalMultiplier: "0" }, null)).not.toContain("现价的");
    expect(render({ ...preview, catalog: [] }, null)).toContain("没有可用价格");
    const disabled = render({ ...preview, catalog: [{ ...channel, active: false }] }, null);
    expect(disabled).toContain("停用");
    expect(disabled).toContain("没有可用价格");
  });

  it("does not turn very small rates into zero or round a decrease into a free rate", () => {
    const tiny = plan(["0.000001", "0.000001", "0"]);
    const row = compareSchemes([channel], [tiny], "0.000001", "0.000001")[0];
    expect(row.target?.amount).toBe("0.000000000000000001");
    expect(priceImpact(row)).toBe("下调 超过 99.99%");
    expect(render({ ...preview, catalog: [tiny] })).toContain("¥0.01");
  });

  it("distinguishes unbinding a disabled catalog entry from activating a disabled channel", () => {
    const data = { ...preview, target: { ...preview.target, enabled: false } };
    const restored = render(data, null, true);
    expect(restored).toContain("目录模型已停用");
    expect(restored).toContain("恢复计价");
    expect(restored).not.toContain("下调 98%");
    const blocked = render({ ...data, channels: [{ ...choice, enabled: false }] }, null, true);
    expect(blocked).toContain("此操作不会将其启用");
    expect(blocked).not.toContain("按原渠道价格恢复可用");
  });
});
