import { beforeEach, describe, expect, it, vi } from "vitest";
import type { StudioMediaTask, StudioModelOption } from "../types";
import { generateStudioAssetBatch } from "../api";
import { missingAssetGroups, readyToFill, submitMissingAssets } from "./asset-fill";
import { candidateSelection, latestEntityTask, type StudioAssetEntity, type StudioAssetKind } from "./asset-view-model";

vi.mock("../api", () => ({ generateStudioAssetBatch: vi.fn() }));
const submit = vi.mocked(generateStudioAssetBatch);
const models: StudioModelOption[] = ["main", "second"].map(id => ({
  id, channelId: id, channelName: id, modelId: "image-v1", name: "Image", type: "image", modalities: ["image"],
}));
const config = { characterModel: "second::image-v1", locationModel: null };
const entity = (id: string, kind: StudioAssetKind = "prop"): StudioAssetEntity => ({
  kind, id, name: id, description: null, generationPrompt: "draw " + id, candidates: [],
});
const candidate = { assetId: "image", id: "look", url: "/look.png", description: null, selected: false, createdAt: "" };
const task = (targetId: string, status: string, updatedAt: string) =>
  ({ id: targetId, targetId, status, updatedAt, kind: "image" }) as StudioMediaTask;

beforeEach(() => { submit.mockReset(); });

describe("missing asset images", () => {
  it("filters aliases, unselected candidates, running tasks and tasks not yet present in the catalog", () => {
    const actor = { ...entity("actor", "character"), candidates: [{ ...candidate, assetId: null, url: null }] };
    const tasks: StudioMediaTask[] = [
      task("look", "running", "1"), task("actor", "failed", "2"),
      { ...task("new-location-image", "queued", "3"), studioTarget: { stage: "assets", assetId: "room" } },
    ];
    expect(latestEntityTask(actor, tasks)?.status).toBe("running");
    const groups = missingAssetGroups([actor, entity("room", "location"),
      { ...entity("pencil"), candidates: [candidate] }, entity("cup"), entity("cup")], tasks, models, config, {});
    expect(groups).toHaveLength(1);
    expect(groups[0].targets.map(item => item.id)).toEqual(["cup"]);
  });

  it("keeps explicit per-kind channels and never substitutes a removed route", () => {
    const targets = [entity("actor", "character"), entity("room", "location"), entity("cup")];
    const groups = missingAssetGroups(targets, [], models, config, {});
    expect(groups.map(group => group.model?.id)).toEqual(["second", "main"]);
    const unresolved = missingAssetGroups(targets, [], models, { ...config, characterModel: "gone::image-v1" }, {});
    expect(readyToFill(unresolved[0])).toBe(false);
    expect(readyToFill(unresolved[1])).toBe(true);
    expect(readyToFill({ ...groups[0], model: { ...models[1], priceHints: {} } })).toBe(false);
    const changed = missingAssetGroups(targets, [], models, config, { character: "main" });
    expect(changed.map(group => group.kinds)).toEqual([["character"], ["location", "prop"]]);
    expect(changed.map(group => group.model?.id)).toEqual(["main", "main"]);
  });

  it("sends each asset's own prompt, handles stale results and reports partial failures separately", async () => {
    const groups = missingAssetGroups([entity("actor", "character"), entity("room", "location"), entity("cup"), entity("note")],
      [], models, config, {});
    submit.mockRejectedValueOnce(new Error("channel offline")).mockResolvedValueOnce({
      batchId: "batch", count: 1,
      results: [{ item: { targetId: "room" }, task: task("image-1", "queued", "1") }],
      skipped: [{ item: { targetId: "cup" }, reason: "active" }],
      failures: [{ item: { targetId: "note" }, message: "balance" }],
    });
    const result = await submitMissingAssets("project", groups, "error");
    expect(submit.mock.calls.map(([, input]) => input.channelId)).toEqual(["second", "main"]);
    expect(submit.mock.calls[1][1]).toMatchObject({ missingOnly: true, items: [
      { targetType: "location", targetId: "room", prompt: "draw room" },
      { targetType: "prop", targetId: "cup", prompt: "draw cup" },
      { targetType: "prop", targetId: "note", prompt: "draw note" },
    ] });
    expect(result.submitted).toBe(1);
    expect(result.skipped).toBe(1);
    expect([...result.accepted]).toEqual([["room", "image-1"]]);
    expect([...result.failed]).toEqual([["actor", "channel offline"], ["note", "balance"]]);
  });

  it("keeps the last item when the project exceeds the batch endpoint limit", async () => {
    const groups = missingAssetGroups(Array.from({ length: 51 }, (_, i) => entity(String(i))), [], models, config, {});
    submit.mockResolvedValue({ batchId: "b", count: 0, results: [] });
    await submitMissingAssets("project", groups, "error");
    expect(submit.mock.calls.map(([, input]) => input.items.length)).toEqual([50, 1]);
    expect(submit.mock.calls[1][1].items[0].targetId).toBe("50");
  });

  it("selects appearance and location records but binds props by parent and image", () => {
    for (const kind of ["character", "location"] as const)
      expect(candidateSelection(entity("root", kind), candidate)).toEqual({ targetType: kind, targetId: "look" });
    expect(candidateSelection(entity("prop"), candidate)).toEqual({ targetType: "prop", targetId: "prop", assetId: "image" });
  });
});
