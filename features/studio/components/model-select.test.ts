import { describe, expect, it } from "vitest";

import type { StudioModelOption } from "../types";
import { getStudioModelLabel, getStudioModelName } from "./model-select";

describe("studio model labels", () => {
  it("removes a channel suffix already included in the model name", () => {
    expect(
      getStudioModelName(model({ name: "gk/grok-4.6 · 新增渠道" })),
    ).toBe("gk/grok-4.6");
  });

  it.each([
    ["deepseek-v4.1-flash · deepseek", "deepseek", "deepseek-v4.1-flash · deepseek"],
    ["agnes-3.0-flash", "agent", "agnes-3.0-flash · agent"],
    ["gpt-6.3-astra · baiye · baiye", "baiye", "gpt-6.3-astra · baiye"],
    ["Studio · Pro", "A", "Studio · Pro · A"],
    ["Studio · Pro", "", "Studio · Pro"],
  ])("shows the channel exactly once for %s", (name, channelName, expected) => {
    expect(getStudioModelLabel({ ...model({ name }), channelName })).toBe(expected);
  });

  it("keeps the same catalog model distinguishable across channels", () => {
    const option = { ...model({ name: "backend-id" }), catalogModel: { name: "Studio · One", key: "studio", enabled: true } };
    expect(getStudioModelLabel({ ...option, channelName: "One" })).toBe("Studio · One");
    expect(getStudioModelLabel({ ...option, channelName: "Two" })).toBe("Studio · One · Two");
  });

  it("keeps a distinct friendly model name", () => {
    expect(getStudioModelName(model({ name: "Storyboard Fast" }))).toBe(
      "Storyboard Fast",
    );
  });
});

function model(input: { name: string }): StudioModelOption {
  return {
    id: "channel-1::gk/grok-4.6",
    channelId: "channel-1",
    channelName: "新增渠道",
    modelId: "gk/grok-4.6",
    name: input.name,
    type: "llm",
    modalities: ["text"],
  };
}
