import { expect, it } from "vitest";
import type { ModelPriceEntry } from "@/lib/billing/pricing-contract";
import type { StudioModelOption } from "../types";
import { textModelPrice } from "./replan-price";

const model = { modelId: "m", providerKey: "channel-one" } as StudioModelOption;
const rate: ModelPriceEntry = {
  id: "rate", provider: "channel-one", model: "m", active: true,
  capability: "text", unit: "request", unitPrice: "0.65",
};

it("keeps per-request replan prices scoped to the active provider and model", () => {
  expect(textModelPrice(model, [{ ...rate, active: false }, { ...rate, provider: "two" }], "en")).toMatch(/unavailable/);
  expect(textModelPrice(model, [rate], "zh-CN")).toBe("¥0.65 / 次请求");
});

it("uses the text catalog rate without substituting a legacy price or guessing a total", () => {
  const binding = { ...model, catalogModelId: "item" };
  const input = { ...rate, catalogModelId: "item", specKey: "default", unit: "1m_input_tokens", unitPrice: "1" };
  const output = { ...input, unit: "1m_output_tokens", unitPrice: "3" };
  expect(textModelPrice(binding, [rate, input], "en")).toMatch(/unavailable/);
  expect(textModelPrice(binding, [rate, input, output], "zh-CN")).toBe("每百万 Token · 输入 ¥1.00 · 输出 ¥3.00");
});
it("looks up only the selected channel when the same catalog or upstream has different group prices", () => {
  for (const catalogModelId of [undefined, "shared"]) {
    const selected = { ...model, channelId: "b", catalogModelId };
    const standard = { ...rate, specKey: "default", catalogModelId, channelIds: ["a"] };
    const discounted = { ...standard, channelIds: ["b", "c"], unitPrice: "0" };
    expect(textModelPrice(selected, [standard, discounted], "zh-CN")).toBe("¥0.00 / 次请求");
    expect(textModelPrice(selected, [standard], "en")).toContain("unavailable");
  }
});
