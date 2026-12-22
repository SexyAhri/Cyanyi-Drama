import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ panels: vi.fn(), panelUpdate: vi.fn(), assets: vi.fn(), assetUpdate: vi.fn(), editorUpdate: vi.fn() }));
vi.mock("@/lib/server/prisma", () => ({ prisma: {} }));

import { markAssetDependentPanelsStale, protectedStatus, storyboardPanelUsesChangedAsset } from "./asset-dependencies";

const db = {
  storyboardPanel: { findMany: mocks.panels, updateMany: mocks.panelUpdate },
  mediaAsset: { findMany: mocks.assets, update: mocks.assetUpdate },
  editorProject: { updateMany: mocks.editorUpdate },
} as never;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.panels.mockResolvedValue([
    { id: "panel-a", storyboard: { episodeId: "episode-1" }, charactersJson: '["A"]', locationName: "Hall", propsJson: '["Key"]', imageAssetId: "image-a", videoAssetId: null, lipSyncAssetId: null },
    { id: "panel-b", storyboard: { episodeId: "episode-1" }, charactersJson: '["B"]', locationName: "Garden", propsJson: '["Coin"]', imageAssetId: "image-b", videoAssetId: null, lipSyncAssetId: null },
    { id: "panel-c", storyboard: { episodeId: "episode-2" }, charactersJson: '["A"]', locationName: "Hall", propsJson: '["Key"]', imageAssetId: null, videoAssetId: "video-c", lipSyncAssetId: null },
  ]);
  mocks.assets.mockResolvedValue([{ id: "image-a", metadataJson: '{"kept":true}' }]);
});

describe("referenced asset invalidation", () => {
  it("matches exact character, location and prop references", () => {
    const panel = { charactersJson: '["Alice","Bob"]', locationName: "Hall", propsJson: '["Key"]' };
    expect(storyboardPanelUsesChangedAsset(panel, { kind: "character", name: "Bob", fields: ["visual_profile"] })).toBe(true);
    expect(storyboardPanelUsesChangedAsset(panel, { kind: "character", name: "Bobby", fields: ["visual_profile"] })).toBe(false);
    expect(storyboardPanelUsesChangedAsset(panel, { kind: "location", name: "Hall", fields: ["selected_reference"] })).toBe(true);
    expect(storyboardPanelUsesChangedAsset(panel, { kind: "prop", name: "Key", fields: ["visual_profile"] })).toBe(true);
  });

  it("prefers a bound ID after a rename and rejects another asset with the same name", () => {
    const panel = {
      charactersJson: '["Alice","Bob"]', locationName: "Hall", propsJson: '["Key"]',
      worldContextJson: JSON.stringify({ assetBindings: { links: [{ kind: "character", name: "Alice", id: "a1" }] } }),
    };
    const changed = { kind: "character" as const, assetId: "a1", name: "Renamed", fields: ["name"] };
    expect(storyboardPanelUsesChangedAsset(panel, changed)).toBe(true);
    expect(storyboardPanelUsesChangedAsset(panel, { ...changed, name: "Alice", assetId: "a2" })).toBe(false);
    expect(storyboardPanelUsesChangedAsset(panel, { ...changed, name: "Bob", assetId: "b1" })).toBe(true);
    expect(storyboardPanelUsesChangedAsset(panel, { ...changed, kind: "prop" })).toBe(false);
  });

  it("preserves approved panels and locked storyboards while flagging adopted segments for review", async () => {
    for (const status of ["approved", "locked", "confirmed", "final", "published"]) expect(protectedStatus(status)).toBe(true);
    const panel = {
      charactersJson: '["A"]', locationName: "Hall", propsJson: null, imageAssetId: null, videoAssetId: null, lipSyncAssetId: null,
      storyboard: { episodeId: "episode-1", status: "draft" }, status: "draft",
    };
    mocks.panels.mockResolvedValueOnce([
      { ...panel, id: "approved", status: "approved", videoSegments: [{ videoAssetId: "piece" }, { videoAssetId: null }] },
      { ...panel, id: "locked", storyboard: { ...panel.storyboard, status: "locked" }, videoAssetId: "picked" },
      { ...panel, id: "draft", videoSegments: [{ videoAssetId: "piece" }] },
    ]);
    const metadata = { kept: 1, productionConfigurationStale: { fields: ["sound.mode"], stamp: "existing" } };
    mocks.assets.mockResolvedValueOnce([{ id: "piece", metadataJson: JSON.stringify(metadata) }, { id: "picked", metadataJson: null }]);
    const panelIds = ["approved", "locked", "draft"];
    const input = {
      userId: "owner", projectId: "project", assets: [],
      panelChanges: new Map(panelIds.map(id => [id, [{ kind: "character" as const, name: "A", fields: ["shot_linkage"] }]])),
    };
    const result = await markAssetDependentPanelsStale(db, input);
    expect(mocks.panels.mock.calls[0][0]).toMatchObject({
      where: { id: { in: panelIds }, storyboard: { projectId: "project", project: { userId: "owner" } } },
      select: { videoSegments: { select: { videoAssetId: true } } },
    });
    expect(result).toEqual({ panelIds, episodeIds: ["episode-1"] });
    expect(mocks.panelUpdate).toHaveBeenCalledWith({ where: { id: { in: ["draft"] } }, data: { status: "stale" } });
    expect(mocks.assets.mock.calls[0][0].where).toEqual({
      id: { in: ["piece", "picked"] }, task: { userId: "owner", projectId: "project" },
    });
    expect(mocks.assetUpdate).toHaveBeenCalledTimes(2);
    const piece = mocks.assetUpdate.mock.calls.find(([args]) => args.where.id === "piece")![0];
    expect(JSON.parse(piece.data.metadataJson)).toMatchObject({
      kept: 1, productionConfigurationStale: {
        stamp: "existing", fields: ["sound.mode", "asset.character.A.shot_linkage"], reason: "referenced_asset_changed",
      },
    });
  });

  it("queues a profile revision without replacing reviewed cues or marking a shot without media as stale", async () => {
    const link = { id: "a1", kind: "character" as const, name: "Alice", cue: "旧造型" };
    const updatedAt = new Date("2026-01-03T00:00:00Z");
    const world = { weather: "雨", assetBindings: { links: [link], pending: ["old"], manual: true } };
    const panel = {
      id: "panel", updatedAt, status: "draft", storyboard: { episodeId: "episode", status: "ready" },
      worldContextJson: JSON.stringify(world), imageAssetId: null, videoAssetId: null, lipSyncAssetId: null,
    };
    mocks.panels.mockResolvedValueOnce([panel, { ...panel, id: "adopted", imageAssetId: "image-a" }]);
    mocks.panelUpdate.mockResolvedValue({ count: 1 });
    const asset = { kind: link.kind, assetId: link.id, name: link.name, fields: ["visual_profile"] };
    const input = { userId: "owner", projectId: "project", assets: [asset, asset] };
    await markAssetDependentPanelsStale(db, input);
    const [first, second] = mocks.panelUpdate.mock.calls.map(([query]) => query);
    expect(first.where).toEqual({ id: "panel", updatedAt });
    expect(first.data).not.toHaveProperty("status");
    expect(JSON.parse(first.data.worldContextJson)).toEqual({
      ...world, assetBindings: { ...world.assetBindings, pending: ["old", "a1"] },
    });
    expect(second).toMatchObject({ where: { id: "adopted", updatedAt }, data: { status: "stale" } });
    mocks.panels.mockResolvedValueOnce([panel]);
    mocks.panelUpdate.mockResolvedValueOnce({ count: 0 });
    await expect(markAssetDependentPanelsStale(db, input)).rejects.toThrow("其他页面更新");
  });

  it("stales only dependent panels, their media, and their episode render", async () => {
    const result = await markAssetDependentPanelsStale(db, {
      userId: "user-1",
      projectId: "project-1",
      assets: [{ kind: "character", name: "A", fields: ["visual_profile"] }],
    });

    expect(result).toEqual({ panelIds: ["panel-a", "panel-c"], episodeIds: ["episode-1", "episode-2"] });
    expect(mocks.panelUpdate).toHaveBeenCalledWith({ where: { id: { in: ["panel-a", "panel-c"] } }, data: { status: "stale" } });
    expect(mocks.assetUpdate).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: "image-a" },
      data: { metadataJson: expect.stringContaining("asset.character.A.visual_profile") },
    }));
    expect(JSON.parse(mocks.assetUpdate.mock.calls[0][0].data.metadataJson)).toMatchObject({ kept: true,
      productionConfigurationStale: { reason: "referenced_asset_changed" } });
    expect(mocks.editorUpdate).toHaveBeenCalledWith({ where: { episodeId: { in: ["episode-1", "episode-2"] } }, data: { renderStatus: "stale" } });
  });
});
