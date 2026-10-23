import { describe, expect, it } from "vitest";
import { groupCatalogChoices } from "./choices";

describe("catalog choices", () => {
  it("groups explicit identities, keeping the selected channel and capability", () => {
    const models = [
      { id: "a", catalogModelId: "shared", type: "llm" },
      { id: "b", catalogModelId: "shared", type: "llm" },
      { id: "image", catalogModelId: "shared", type: "image" },
      { id: "other", catalogModelId: "independent", type: "llm" },
    ];
    expect(groupCatalogChoices(models, "b").map(value => value.id)).toEqual(["b", "image", "other"]);
  });
  it("does not merge unbound names or lose an explicitly selected disabled model", () => {
    const models = [
      { id: "a", name: "same" }, { id: "b", name: "same" },
      { id: "disabled", catalogModelId: "disabled", catalogModel: { enabled: false } },
    ];
    expect(groupCatalogChoices(models).map(value => value.id)).toEqual(["a", "b"]);
    expect(groupCatalogChoices(models, "disabled").map(value => value.id)).toEqual(["a", "b", "disabled"]);
  });
});
