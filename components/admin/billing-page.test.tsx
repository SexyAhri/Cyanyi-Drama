import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadBillingAccounts, loadModelPricing } from "./billing-data";
import { modelPricePlans, draftForPlan, draftRates, pricePlanSummary } from "./model-price-plan";
import { ModelPricePanel, PriceRateFields } from "./model-price-panel";
import { specFromFields, specLabel } from "./model-price-spec";
import { billingBreakdownLines } from "@/lib/billing/display";

const channel = { id: "c", providerKey: "custom", name: "Plus", models: [{ id: "test-model", type: "llm", name: "Test · Plus", selected: true }] };
const base = { id: "price-1", provider: "custom", model: "test-model", capability: "text", unit: "request", unitPrice: "0.02", active: true };

describe("billing page requests", () => {
  const accounts = { users: [{ id: "u" }], balances: [{ id: "b" }], transactions: [{ id: "t" }] };
  const signal = new AbortController().signal;
  afterEach(() => { vi.unstubAllGlobals(); });

  it("handles a price failure immediately while a channel is pending and keeps balances available", async () => {
    let finishChannel!: (response: Response) => void;
    const channelResponse = new Promise<Response>(resolve => { finishChannel = resolve; });
    const requests = vi.fn(async (url: string) => {
      if (url === "/api/billing/prices") return new Response("Internal Server Error", { status: 500 });
      if (url === "/api/channels") return channelResponse;
      if (url === "/api/model-catalog") return Response.json({ models: [] });
      return Response.json(accounts);
    });
    vi.stubGlobal("fetch", requests);
    const pricing = loadModelPricing(signal);
    const failure = expect(pricing).rejects.toThrow("模型价格加载失败");
    expect(requests.mock.calls.map(([url]) => url)).toEqual(["/api/billing/prices", "/api/channels", "/api/model-catalog"]);
    await expect(loadBillingAccounts(signal)).resolves.toEqual(accounts);
    await failure;
    finishChannel(new Response(null, { status: 502 }));
    requests.mockImplementationOnce(async () => Response.json({ prices: [base], multiplier: "0" }))
      .mockImplementationOnce(async () => Response.json({ channels: [channel] }));
    await expect(loadModelPricing(signal)).resolves.toEqual({
      prices: [base], multiplier: "0", channels: [channel], catalogModels: [],
    });
  });

  it("preserves the price API's migration message and rejects incomplete admin data", async () => {
    const requests = vi.fn(async (url: string) => {
      if (url === "/api/channels") return Response.json({ channels: [] });
      if (url === "/api/model-catalog") return Response.json({ models: [] });
      return Response.json({ prices: [] });
    });
    requests.mockResolvedValueOnce(Response.json({ message: "请先执行数据库迁移" }, { status: 503 }));
    vi.stubGlobal("fetch", requests);
    await expect(loadModelPricing(signal)).rejects.toThrow("请先执行数据库迁移");
    await expect(loadModelPricing(signal)).rejects.toThrow("模型价格数据不完整");
    await expect(loadBillingAccounts(signal)).rejects.toThrow("余额与流水数据不完整");
  });

  it("keeps pricing available when the account request fails", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url === "/api/admin/billing") throw new TypeError("Network error");
      if (url === "/api/channels") return Response.json({ channels: [channel] });
      if (url === "/api/model-catalog") return Response.json({ models: [] });
      return Response.json({ prices: [base], multiplier: "1" });
    }));
    await expect(loadBillingAccounts(signal)).rejects.toThrow("余额与流水加载失败");
    await expect(loadModelPricing(signal)).resolves.toMatchObject({ prices: [base], multiplier: "1" });
  });
});

describe("conventional model pricing editor", () => {
  it("groups additive legacy rows into one model and requires an explicit new price", () => {
    const plans = modelPricePlans([channel], [base, { ...base, id: "price-2", unit: "1k_character", unitPrice: "0.003" }]);
    expect(plans).toHaveLength(1);
    expect(plans[0].legacy).toBe(true);
    expect(draftForPlan(plans[0])).toEqual({ mode: "tokens", values: {} });
    expect(pricePlanSummary(plans[0])).toContain("¥0.01/千字符");
  });
  it("distinguishes unpriced and disabled plans and retains disabled base rates for editing", () => {
    const missing = modelPricePlans([channel], []);
    expect(missing[0]).toMatchObject({ label: "Test", channel: "Plus", prices: [], legacy: false, disabled: false });
    expect(draftForPlan(missing[0]).mode).toBe("tokens");
    const disabled = modelPricePlans([channel], [{ ...base, active: false, unitPrice: "0", baseUnitPrice: "0.12" }]);
    expect(pricePlanSummary(disabled[0])).toBe("已停用");
    expect(draftForPlan(disabled[0])).toEqual({ mode: "request", values: { request: "0.12" } });
  });

  it("never lists unselected, deleted, unmatched or unbound catalog entries", () => {
    const catalog = { id: "unused", key: "unused", name: "Unused", capabilities: ["text"], enabled: true, version: 1 };
    const prices = [base, { ...base, catalogModelId: catalog.id }, { ...base, model: "not-selected", preset: true }];
    expect(modelPricePlans([], prices, [catalog])).toEqual([]);
    const channels = [{ ...channel, models: [...channel.models, { ...channel.models[0], id: "not-selected", selected: false }] }];
    const plans = modelPricePlans(channels, prices, [catalog]);
    expect(plans).toHaveLength(1);
    expect(plans[0].prices).toEqual([base]);
  });

  it("deduplicates capability rows shared by selected bindings and limits catalog capabilities", () => {
    const catalog = { id: "shared", key: "shared", name: "Shared", capabilities: ["image", "audio"], enabled: true, version: 1 };
    const model = { ...channel.models[0], capabilities: { modalities: ["image", "text", "unknown"] } };
    const one = { ...channel, models: [model, { ...model, catalogModelId: catalog.id }] };
    const two = { ...channel, id: "other", name: "Two", models: [model] };
    const plans = modelPricePlans([one, two], [base], [catalog]);
    expect(plans.map(plan => [plan.model, plan.capability, plan.channel])).toEqual([
      ["test-model", "text", "Plus / Two"], ["test-model", "image", "Plus / Two"], ["shared", "image", "Plus"],
    ]);
  });

  it("separates channel-only specifications and uses base prices in drafts when the multiplier is zero", () => {
    const channels = [{ ...channel, models: [{ ...channel.models[0], type: "video" }] }];
    const prices = ["resolution=480p", "default"].map((specKey, index) => ({
      ...base, id: specKey, capability: "video", specKey, unit: "second", baseUnitPrice: index ? "0.6" : "0.35", unitPrice: "0",
    }));
    const plans = modelPricePlans(channels, prices);
    expect(plans.map(plan => plan.specKey)).toEqual(["default", "resolution=480p"]);
    expect(pricePlanSummary(plans[0])).toBe("¥0.00/秒");
    expect(pricePlanSummary(plans[0], true)).toBe("¥0.60/秒");
    expect(draftRates(draftForPlan(plans[1]))).toEqual([{ unit: "second", unitPrice: "0.35" }]);
    const html = renderToStaticMarkup(createElement(ModelPricePanel, { channels, prices, multiplier: "0", onChange: vi.fn() }));
    expect(html.match(/新增规格/g)).toHaveLength(1);
    expect(html).toContain("统一倍率");
    expect(html).toContain("¥0.60/秒");
    expect(html).toContain("¥0.00/秒");
  });

  it("rounds the displayed price without changing the editable or submitted base rate", () => {
    const [plan] = modelPricePlans([channel], [{ ...base, unitPrice: "0.121", baseUnitPrice: "0.120001" }]);
    expect(pricePlanSummary(plan)).toBe("¥0.13/次请求");
    expect(pricePlanSummary(plan, true)).toBe("¥0.13/次请求");
    expect(draftRates(draftForPlan(plan))).toEqual([{ unit: "request", unitPrice: "0.120001" }]);
  });

  it("composes canonical specs from fields and rejects empty or injected conditions", () => {
    expect(specFromFields({ quality: " HIGH ", resolution: "2K", ratio: "" })).toBe("quality=high&resolution=2k");
    expect(specLabel("quality=high&resolution=2k")).toBe("画质 high · 分辨率 2k");
    expect(() => specFromFields({ resolution: "  " })).toThrow("至少填写");
    expect(() => specFromFields({ resolution: "2k&quality=low" })).toThrow("条件值");
  });
  it("submits an exclusive complete plan, preserving explicit zero rates", () => {
    const values = { "1m_input_tokens": "2", "1m_output_tokens": "8", "1m_cached_input_tokens": "0", request: "0.02" };
    expect(draftRates({ mode: "tokens", values })).toEqual([{ unit: "1m_input_tokens", unitPrice: "2" }, { unit: "1m_output_tokens", unitPrice: "8" }, { unit: "1m_cached_input_tokens", unitPrice: "0" }]);
    expect(draftRates({ mode: "request", values })).toEqual([{ unit: "request", unitPrice: "0.02" }]);
  });
  it("renders labeled million-token prices, supports free prices and a responsive field grid", () => {
    const html = renderToStaticMarkup(createElement(PriceRateFields, { disabled: false, draft: { mode: "tokens", values: {} }, onChange: vi.fn() }));
    expect(html).toContain('for="rate-1m_input_tokens"');
    expect(html).toContain('min="0"');
    expect(html).toContain("sm:grid-cols-3");
    expect(html).toContain("百万 Token");
    expect(html).toContain("缓存读取");
    expect(html).not.toContain("字符");
  });
  it("shows cache and uncached charges separately in the recorded bill", () => {
    const lines = billingBreakdownLines(JSON.stringify({ tokenMetered: true, components: [{ unit: "1m_input_tokens", quantity: 0.0008, unitPrice: "2", amount: "0.0016" }, { unit: "1m_cached_input_tokens", quantity: 0.0002, unitPrice: "0.2", amount: "0.00004" }] }));
    expect(lines[0]).toContain("800 Token × ¥2.00/M ≈ ¥0.01");
    expect(lines[1]).toContain("缓存读取 200 Token × ¥0.20/M ≈ ¥0.01");
  });
  it("keeps specification prices separate while showing all linked channels", () => {
    const catalog = { id: "shared", key: "shared", name: "Shared", capabilities: ["image"], enabled: true, version: 1 };
    const channels = ["a", "b", "c"].map(id => ({ id, name: id, providerKey: id, models: [{ id, name: id, type: "image", catalogModelId: "shared" }] }));
    const prices = ["default", "resolution=2k"].map((specKey, index) => ({ ...base, id: specKey, catalogModelId: "shared", capability: "image", unit: "image", specKey, unitPrice: String(index + 1), priceVersion: 1 }));
    const plans = modelPricePlans(channels, prices, [catalog]);
    expect(plans).toHaveLength(2);
    expect(plans.map(plan => plan.specKey)).toEqual(["default", "resolution=2k"]);
    expect(plans.every(plan => plan.channel === "a / b / c" && plan.prices.length === 1 && !plan.legacy)).toBe(true);
  });
});
it("keeps separate grouped prices and spec drafts for both catalog and channel-only rates", () => {
  const catalog = { id: "shared", name: "Shared", key: "shared", capabilities: ["text"], enabled: true, version: 1 };
  const group = { id: "discount", name: "制作组", multiplier: "0.8", sortOrder: 1, restricted: false, enabled: true };
  for (const catalogModelId of [undefined, catalog.id]) {
    const models = [{ ...channel.models[0], catalogModelId }];
    const pair = [{ ...channel, models }, { ...channel, models, id: "b", name: "Other", group }];
    const rate = { ...base, catalogModelId, baseUnitPrice: "0.02", specKey: "default" };
    const prices = [{ ...rate, channelIds: ["c"] }, { ...rate, id: "d", channelGroup: group, channelIds: ["b"], unitPrice: "0.016" }];
    const plans = modelPricePlans(pair, prices, [catalog]);
    expect(plans).toHaveLength(2);
    expect(plans[0].family).toBe(plans[1].family);
    expect(plans[0].group).not.toBe(plans[1].group);
    expect(plans.map(plan => [plan.channel, plan.prices.map(rate => rate.unitPrice)])).toEqual([["Plus", ["0.02"]], ["Other", ["0.016"]]]);
    expect(draftRates(draftForPlan(plans[1]))).toEqual([{ unit: "request", unitPrice: "0.02" }]);
    const html = renderToStaticMarkup(createElement(ModelPricePanel, { channels: pair, prices, multiplier: "1", onChange: vi.fn(), catalogModels: [catalog] }));
    expect(html).toContain("2 个分组");
    expect(html).toContain("按渠道分组筛选价格");
  }
});
