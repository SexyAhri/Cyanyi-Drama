import { beforeEach, describe, expect, it, vi } from "vitest";
import { readBindings, readContext } from "@/lib/production/visual-bindings";
import { applyLinkage, previewLinkage } from "./shot-linkage";

const mocks = vi.hoisted(() => {
  const db = {
    project: { findFirst: vi.fn() },
    storyboard: { updateMany: vi.fn(), update: vi.fn() },
    storyboardPanel: { updateMany: vi.fn(), findMany: vi.fn() },
    mediaAsset: { findMany: vi.fn(), update: vi.fn() },
    editorProject: { updateMany: vi.fn() },
  };
  return { db, archive: vi.fn(), transaction: vi.fn(async (work: (tx: unknown) => Promise<unknown>) => work(db)) };
});
vi.mock("@/lib/server/prisma", () => ({ prisma: { ...mocks.db, $transaction: mocks.transaction } }));
vi.mock("@/lib/novel/storyboard-history", () => ({ archiveStoryboard: mocks.archive }));

const db = mocks.db;
const owner = { userId: "owner", projectId: "drama" };
const actor = { id: "actor", name: "阿良", kind: "character" } as const;
const place = { id: "shop", name: "面摊", kind: "location" } as const;
const target = { kind: actor.kind, assetId: actor.id };
const updatedAt = new Date("2026-02-02T00:00:00Z");
type Action = Parameters<typeof applyLinkage>[1];
const action = (revision: string): Action => ({ mode: "repair", scope: "shot", anchor: "one", ids: ["one"], revision });
const json = JSON.stringify;

function profile(visualIdentity: string) {
  return json({ version: 1, source: "manual", spec: {
    visualIdentity, shapeAndStructure: "线条利落", surfaceAndStyling: "哑光", colorPalette: "灰蓝",
    lightingAndPresentation: "摄影棚白底", signatureDetails: ["细纹"], consistencyRules: ["保持配色"],
    negativePrompt: "避免反光", inferenceNotes: ["设计说明"],
  } });
}

function shot(id = "one", overrides: Record<string, unknown> = {}) {
  return {
    id, panelIndex: 0, updatedAt, sceneNumber: 0, clipId: "scene",
    clip: { clipIndex: 0, propsJson: json(["面", "空碗", "葱花与葱白"]), screenplay: null },
    status: "ready", locationName: place.name, charactersJson: json([actor.name]), propsJson: json(["面"]),
    description: "蒙面人站在面摊前。", cameraMove: "面部特写",
    imagePrompt: "阿良站在面摊前。", videoPrompt: "阿良抬头。", firstLastFramePrompt: null,
    imagePromptDesignJson: null, videoPromptDesignJson: null, firstLastFramePromptDesignJson: null,
    worldContextJson: json({ source: "story-package", dialogueLedger: [], weather: "小雨",
      referenceScopes: [{ assetName: "阿良", inherit: ["眼神"], exclude: [] }, { assetName: "面" }] }),
    startStateJson: json({ hands: "阿良捧着空碗" }), endStateJson: null,
    motionBeatsJson: json([{ action: "阿良将葱花放入碗里。" }]),
    voiceLines: [], speakingCharacter: null, lipSyncText: null, subtitleText: null, voiceoverText: null,
    imageAssetId: null, videoAssetId: null, lipSyncAssetId: null, videoSegments: [],
    ...overrides,
  };
}

function episode(number: number, panels: ReturnType<typeof shot>[], status = "ready") {
  return { id: "ep" + number, episodeNumber: number, storyboard: { id: "board" + number, version: 5, status, panels } };
}

function project(...episodes: ReturnType<typeof episode>[]) {
  return {
    characters: [{ id: actor.id, name: actor.name, visualProfileJson: profile("少年短发") }],
    locations: [{ id: place.id, name: place.name, visualProfileJson: profile("木架摊位") }],
    props: ["面", "空碗", "葱花与葱白"].map((name, i) => ({ id: "prop" + i, name, visualProfileJson: null })),
    workflowRuns: [], mediaTasks: [], episodes,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  db.project.findFirst.mockResolvedValue(project(episode(1, [shot()])));
  db.storyboard.updateMany.mockResolvedValue({ count: 1 });
  db.storyboardPanel.updateMany.mockResolvedValue({ count: 1 });
  db.storyboardPanel.findMany.mockResolvedValue([]);
  db.mediaAsset.findMany.mockResolvedValue([]);
});

describe("shot linkage preview and adoption", () => {
  it("repairs legacy prop collisions from opening poses and beats, without copying visual cues or editing prompts", async () => {
    const { rows, revision } = await previewLinkage(owner);
    expect(db.project.findFirst.mock.calls[0][0].where).toEqual({ id: owner.projectId, userId: owner.userId });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: "one", added: ["空碗", "葱花与葱白"], removed: ["面"], media: 0 });
    expect(db.storyboardPanel.updateMany).not.toHaveBeenCalled();
    expect(mocks.archive).not.toHaveBeenCalled();
    expect(await applyLinkage(owner, action(revision))).toEqual({ changed: 1, episodes: 1 });
    const { data, where } = db.storyboardPanel.updateMany.mock.calls[0][0];
    expect(where).toMatchObject({ id: "one", storyboardId: "board1", updatedAt });
    expect(Object.keys(data).sort()).toEqual(["propsJson", "worldContextJson"]);
    expect(JSON.parse(data.propsJson)).toEqual(["空碗", "葱花与葱白"]);
    const world = readContext(data.worldContextJson);
    expect(world).toMatchObject({ weather: "小雨", dialogueLedger: [],
      imageReferenceSlots: ["阿良", "空碗", "葱花与葱白", "面摊"].map((name, i) => ({ name, number: i + 1 })),
      referenceScopes: [{ assetName: "阿良", inherit: ["眼神"] }, { assetName: "空碗" },
        { assetName: "葱花与葱白" }, { assetName: "面摊" }],
    });
    expect(readBindings(world).links.every(link => !link.cue)).toBe(true);
    expect(db.mediaAsset.update).not.toHaveBeenCalled();
  });

  it("keeps explicit prop choices and rejects a repair with no eligible changes", async () => {
    const worldContextJson = json({ source: "story-package", assetBindings: { links: [], explicitProps: ["面"] } });
    db.project.findFirst.mockResolvedValue(project(episode(1, [shot("one", { worldContextJson })])));
    const { rows, revision } = await previewLinkage(owner);
    expect(rows[0]).toMatchObject({ added: [], removed: [] });
    await expect(applyLinkage(owner, action(revision))).rejects.toMatchObject({ status: 409 });
    expect(mocks.archive).not.toHaveBeenCalled();
  });

  it("synchronizes only the selected asset, retaining other approved cues and pending changes", async () => {
    const location = { ...place, cue: "保留原场景" };
    const worldContextJson = json({ source: "story-package", assetBindings: {
      links: [{ ...actor, cue: "原造型" }, location], pending: [actor.id, place.id],
    } });
    db.project.findFirst.mockResolvedValue(project(episode(1, [
      shot("one", { worldContextJson }), shot("unrelated", { charactersJson: "[]" }),
    ])));
    const { rows, revision } = await previewLinkage(owner, target);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      added: [], removed: [], cues: [{ name: actor.name, before: "原造型", after: expect.stringContaining("少年短发") }],
    });
    expect(rows[0].cues[0].after).not.toContain("摄影棚白底");
    const sync = { ...action(revision), mode: "sync" as const, target };
    await expect(applyLinkage(owner, { ...sync, ids: ["unrelated"] })).rejects.toMatchObject({ status: 409 });
    await expect(applyLinkage(owner, { ...sync, target: undefined })).rejects.toMatchObject({ status: 409 });
    expect(mocks.archive).not.toHaveBeenCalled();
    await applyLinkage(owner, sync);
    const { data } = db.storyboardPanel.updateMany.mock.calls[0][0];
    expect(Object.keys(data)).toEqual(["worldContextJson"]);
    const bindings = readBindings(readContext(data.worldContextJson));
    expect(bindings.links).toContainEqual({ ...actor, cue: rows[0].cues[0].after });
    expect(bindings.links).toContainEqual(location);
    expect(bindings.pending).toEqual([place.id]);
  });

  it("limits a prop repair to the chosen prop, leaving other suggestions pending", async () => {
    const bowl = { kind: "prop" as const, assetId: "prop1" };
    const { rows, revision } = await previewLinkage(owner, bowl);
    expect(rows[0]).toMatchObject({ added: ["空碗"], removed: [], cues: [] });
    await applyLinkage(owner, { ...action(revision), target: bowl });
    expect(JSON.parse(db.storyboardPanel.updateMany.mock.calls[0][0].data.propsJson)).toEqual(["面", "空碗"]);
  });

  it("flags an adopted segment after removing its last binding, without borrowing changes from another shot", async () => {
    const first = shot("one", {
      charactersJson: "[]", locationName: null, description: "蒙面人转身。",
      startStateJson: null, motionBeatsJson: null, videoSegments: [{ videoAssetId: "segment" }],
    });
    const second = shot("two", { panelIndex: 1, propsJson: "[]", imageAssetId: "still" });
    db.project.findFirst.mockResolvedValue(project(episode(1, [first, second])));
    const { revision, rows } = await previewLinkage(owner);
    expect(rows[0]).toMatchObject({ added: [], removed: ["面"], media: 1 });
    expect(rows[1]).toMatchObject({ added: ["空碗", "葱花与葱白"], removed: [], media: 1 });
    const storyboard = { episodeId: "ep1", status: "ready" };
    db.storyboardPanel.findMany.mockResolvedValueOnce([
      { ...first, storyboard, propsJson: "[]" },
      { ...second, storyboard, propsJson: json(rows[1].added) },
    ]);
    db.mediaAsset.findMany.mockResolvedValueOnce([
      { id: "segment", metadataJson: null }, { id: "still", metadataJson: null },
    ]);
    await applyLinkage(owner, { ...action(revision), ids: ["one", "two"], scope: "episode" });
    const update = db.storyboardPanel.updateMany.mock.calls[0][0].data;
    expect(update).toMatchObject({ propsJson: "[]", status: "stale" });
    expect(update).not.toHaveProperty("videoSegments");
    const fields = (id: string) => {
      const [write] = db.mediaAsset.update.mock.calls.find(([args]) => args.where.id === id) ?? [];
      expect(write).toBeDefined();
      return JSON.parse(write.data.metadataJson).productionConfigurationStale.fields;
    };
    expect(fields("segment")).toEqual(["asset.prop.面.shot_linkage"]);
    expect(fields("still").sort()).toEqual(["asset.prop.空碗.shot_linkage", "asset.prop.葱花与葱白.shot_linkage"].sort());
    expect(db.editorProject.updateMany).toHaveBeenCalledWith({
      where: { episodeId: { in: ["ep1"] } }, data: { renderStatus: "stale" },
    });
  });

  it("marks only the selected asset as stale when syncing one member of a cast or scene", async () => {
    const panel = shot("one", { imageAssetId: "still" });
    db.project.findFirst.mockResolvedValue(project(episode(1, [panel])));
    const { revision } = await previewLinkage(owner, target);
    db.storyboardPanel.findMany.mockResolvedValueOnce([{ ...panel, storyboard: { episodeId: "ep1", status: "ready" } }]);
    db.mediaAsset.findMany.mockResolvedValueOnce([{ id: "still", metadataJson: null }]);
    await applyLinkage(owner, { ...action(revision), target, mode: "sync" });
    expect(db.mediaAsset.update).toHaveBeenCalledOnce();
    const metadata = JSON.parse(db.mediaAsset.update.mock.calls[0][0].data.metadataJson);
    expect(metadata.productionConfigurationStale.fields).toEqual(["asset.character.阿良.shot_linkage"]);
  });

  it("locks, archives and increments each storyboard once before any panel writes on it", async () => {
    db.project.findFirst.mockResolvedValue(project(
      episode(1, [shot(), shot("two", { panelIndex: 1 })]), episode(2, [shot("three")]),
    ));
    const { revision } = await previewLinkage(owner);
    const result = await applyLinkage(owner, { ...action(revision), ids: ["one", "two", "three"], scope: "series" });
    expect(result).toEqual({ changed: 3, episodes: 2 });
    expect(mocks.transaction).toHaveBeenCalledWith(expect.any(Function), expect.objectContaining({ isolationLevel: "Serializable" }));
    expect(db.storyboard.updateMany).toHaveBeenCalledTimes(2);
    expect(mocks.archive).toHaveBeenCalledTimes(2);
    expect(db.storyboard.update).toHaveBeenCalledTimes(2);
    expect(db.storyboardPanel.updateMany).toHaveBeenCalledTimes(3);
    for (const i of [0, 1]) {
      const episodeId = "ep" + (i + 1), id = "board" + (i + 1);
      expect(db.storyboard.updateMany.mock.calls[i][0].where).toMatchObject({
        id, episodeId, version: 5, projectId: owner.projectId, project: { userId: owner.userId },
      });
      expect(mocks.archive.mock.calls[i]).toEqual([db, { ...owner, episodeId }]);
      expect(db.storyboard.update.mock.calls[i][0]).toMatchObject({ where: { id }, data: { version: { increment: 1 } } });
      expect(db.storyboard.updateMany.mock.invocationCallOrder[i]).toBeLessThan(mocks.archive.mock.invocationCallOrder[i]);
      expect(mocks.archive.mock.invocationCallOrder[i]).toBeLessThan(db.storyboardPanel.updateMany.mock.invocationCallOrder[i * 2]);
    }
  });
});

describe("shot linkage write guards", () => {
  it("hides foreign projects and unknown or mismatched assets", async () => {
    db.project.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce(null);
    await expect(previewLinkage(owner)).rejects.toMatchObject({ status: 404 });
    await expect(applyLinkage(owner, action("0".repeat(64)))).rejects.toMatchObject({ status: 404 });
    await expect(previewLinkage(owner, { kind: "prop", assetId: actor.id })).rejects.toMatchObject({ status: 404 });
    await expect(previewLinkage(owner, { ...target, assetId: "foreign" })).rejects.toMatchObject({ status: 404 });
    expect(mocks.archive).not.toHaveBeenCalled();
  });

  it.each([
    ["board", {}, "locked", {}],
    ["shot", { status: "approved" }, "ready", {}],
    ["manual", { worldContextJson: json({ source: "story-package", assetBindings: { manual: true } }) }, "ready", {}],
    ["unattributed", { worldContextJson: null }, "ready", {}],
    ["image", { imagePromptDesignJson: "{}" }, "ready", {}],
    ["video", { videoPromptDesignJson: "{}" }, "ready", {}],
    ["paired", { firstLastFramePromptDesignJson: "{}" }, "ready", {}],
    ["recreated", { worldContextJson: json({ assetBindings: { links: [{ ...actor, id: "retired" }] } }) }, "ready", {}],
    ["workflow", {}, "ready", { workflowRuns: [{ id: "job", episodeId: "ep1" }] }],
    ["project media", {}, "ready", { mediaTasks: [{ id: "render", episodeId: null }] }],
  ] as const)("rejects edits to protected rows (%s), even with a current preview", async (_, overrides, status, extra) => {
    db.project.findFirst.mockResolvedValue({ ...project(episode(1, [shot("one", overrides)], status)), ...extra });
    const { rows, revision } = await previewLinkage(owner);
    expect(rows[0].blocked).toBeTruthy();
    for (const mode of ["repair", "sync"] as const)
      await expect(applyLinkage(owner, { ...action(revision), mode })).rejects.toMatchObject({ status: 409 });
    expect(db.storyboard.updateMany).not.toHaveBeenCalled();
    expect(mocks.archive).not.toHaveBeenCalled();
  });

  it("allows changing references for a shot with older sources after showing the source change", async () => {
    db.project.findFirst.mockResolvedValue(project(episode(1, [shot("one", { status: "stale" })])));
    const { rows, revision } = await previewLinkage(owner);
    expect(rows[0].blocked).toBeUndefined();
    expect(rows[0].issues).toEqual(expect.arrayContaining([expect.objectContaining({ area: "source", message: "上游内容已变动" })]));
    await applyLinkage(owner, action(revision));
    expect(db.storyboardPanel.updateMany).toHaveBeenCalledOnce();
  });

  it("rejects expired previews, changed profiles and in-flight task changes before locking", async () => {
    const { revision } = await previewLinkage(owner);
    const changed = project(episode(1, [shot()]));
    changed.characters[0].visualProfileJson = profile("改为长发");
    db.project.findFirst.mockResolvedValueOnce(changed)
      .mockResolvedValueOnce(project(episode(1, [shot("one", { updatedAt: new Date(0) })])))
      .mockResolvedValueOnce({ ...project(episode(1, [shot()])), mediaTasks: [{ id: "render", episodeId: "ep1" }] });
    for (let i = 0; i < 3; i++)
      await expect(applyLinkage(owner, action(revision))).rejects.toMatchObject({ status: 409 });
    expect(db.storyboard.updateMany).not.toHaveBeenCalled();
  });

  it("rejects a whole batch on duplicate, unknown or out-of-scope shots", async () => {
    db.project.findFirst.mockResolvedValue(project(
      episode(1, [shot(), shot("two", { clipId: "another-scene" })]), episode(2, [shot("other-episode")]),
    ));
    const { revision } = await previewLinkage(owner);
    const invalid: Partial<Action>[] = [
      { anchor: "missing" }, { ids: ["one", "one"] }, { ids: ["one", "foreign"] },
      { scope: "shot", ids: ["two"] }, { scope: "scene", ids: ["one", "two"] },
      { scope: "scene", ids: ["other-episode"] }, { scope: "episode", ids: ["one", "other-episode"] },
    ];
    for (const override of invalid)
      await expect(applyLinkage(owner, { ...action(revision), ...override })).rejects.toMatchObject({ status: 409 });
    expect(mocks.archive).not.toHaveBeenCalled();
    expect(db.storyboardPanel.updateMany).not.toHaveBeenCalled();
  });

  it("aborts on optimistic version and panel timestamp conflicts", async () => {
    const { revision } = await previewLinkage(owner);
    db.storyboard.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(applyLinkage(owner, action(revision))).rejects.toMatchObject({ status: 409 });
    expect(mocks.archive).not.toHaveBeenCalled();
    expect(db.storyboardPanel.updateMany).not.toHaveBeenCalled();
    db.storyboardPanel.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(applyLinkage(owner, action(revision))).rejects.toMatchObject({ status: 409 });
    expect(db.mediaAsset.update).not.toHaveBeenCalled();
  });
});
