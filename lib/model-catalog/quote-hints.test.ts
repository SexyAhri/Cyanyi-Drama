import { expect, it } from "vitest";
import { modelOptionHint, modelQuoteHint } from "./quote-hints";
import { defaultChannelGroup } from "@/lib/channel-groups/contract";

it("labels each capability using its own unit and preserves zero and specification ranges", () => {
  const model = { channelGroup: { ...defaultChannelGroup, id: "offer", name: "试用", multiplier: "0.6" }, channelName: "One", type: "image",
    priceHints: { image: [{ unit: "image", min: "0.09", max: "0.18" }], video: [{ unit: "second", min: "0", max: "0" }] } };
  expect(modelOptionHint(model)).toBe("One · 试用 · 0.6× · ¥0.09–0.18/张");
  expect(modelQuoteHint(model, true, "video")).toBe("¥0.00/s");
  expect(modelQuoteHint(model, false, "text")).toBe("暂无可用价格");
});

it("merges the ends of a range when both display the same cent", () => {
  expect(modelQuoteHint({ type: "image", priceHints: {
    image: [{ unit: "image", min: "0.1201", max: "0.129" }],
  } })).toBe("¥0.13/张");
});

it("uses per-million token prices for a text option", () => {
  const model = { type: "llm", priceHints: { text: [
    { unit: "1m_output_tokens", min: "5.376", max: "5.376" }, { unit: "1m_input_tokens", min: "53.76", max: "53.76" },
  ] } };
  expect(modelQuoteHint(model)).toBe("输入 ¥53.76 · 输出 ¥5.38 / 百万 Token");
});
