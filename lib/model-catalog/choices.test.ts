import { describe, expect, it } from "vitest";
import { groupCatalogChoices, projectModelKey, projectPromptSettings, resolveProjectModel } from "./choices";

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
it("keeps one choice per group and preserves the manually selected channel within it", () => {
  const items = ["a", "b", "c"].map(id => ({ id, type: "image", catalogModelId: "film", channelGroup: { id: id === "a" ? null : "discount" } }));
  expect(groupCatalogChoices(items, "c").map(item => item.id)).toEqual(["a", "c"]);
});
describe("project model preferences", () => {
  const models = ["retail", "saving"].map(channelId => ({ channelId, id: "row-" + channelId, modelId: "film" }));
  it("restores the selected route across settings and studio even when the upstream name is shared", () => {
    const key = projectModelKey(models[1]);
    expect(key).toBe("saving::film");
    expect(resolveProjectModel(models, key)).toBe(models[1]);
    expect(resolveProjectModel(models.map(model => ({ ...model, id: projectModelKey(model) })), key)?.channelId).toBe("saving");
    expect(resolveProjectModel(models.slice(0, 1), key)).toBeUndefined();
  });
  it("reads old model names and row IDs and defaults only when no preference exists", () => {
    expect(resolveProjectModel(models, "film")).toBe(models[0]);
    expect(resolveProjectModel(models, "row-saving")).toBe(models[1]);
    expect(resolveProjectModel(models, null)).toBe(models[0]);
    expect(resolveProjectModel([], null)).toBeUndefined();
    expect(resolveProjectModel(models, "retired")).toBeUndefined();
  });
  it("keeps channel identifiers out of the assistant model settings", () => {
    const settings = { analysisModel: "saving::film::edition", audioModel: null, artStyle: "custom::ink" };
    expect(projectPromptSettings(settings)).toEqual({ ...settings, analysisModel: "film::edition" });
    expect(settings.analysisModel).toBe("saving::film::edition");
  });
});
