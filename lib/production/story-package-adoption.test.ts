import { beforeEach, describe, expect, it, vi } from "vitest";
import { adoptStoryPackage } from "./story-package-adoption";
import { syncAdoptedPackageProduction } from "./story-package-production";
import { makePackage } from "./story-package-test-fixture";

const transaction = vi.hoisted(() => vi.fn());
vi.mock("@/lib/server/prisma", () => ({ prisma: { $transaction: transaction } }));

const input = { userId: "owner", projectId: "project", deliverableId: "package" };

function setup() {
  const story = makePackage();
  // The source of episode one need not be the first outline in the array.
  story.episodeOutlines.reverse();
  const row = {
    id: input.deliverableId, version: 2, scopeType: "project", scopeId: input.projectId,
    status: "draft", deliverableType: "story_bible",
    payload: { packageFormat: "cyanyi-story-package-v1", storyPackage: story },
  };
  const episode = {
    id: "ep-1", episodeNumber: 1, novelText: "", activeSourceId: "",
    clips: [] as string[], storyboard: null, voiceLines: [], project: { config: null },
    _count: { clips: 0, voiceLines: 0, mediaTasks: 0, workflowRuns: 0 },
  };
  const source = { id: "", content: "", instructions: "" };
  const asset = { upsert: vi.fn(async ({ create }: { create: object }) => create), update: vi.fn() };
  const tx = {
    productionDeliverable: {
      findFirst: vi.fn().mockResolvedValue(row),
      update: vi.fn(async ({ data }: { data: object }) => Object.assign(row, data)),
    },
    productionApprovalGate: { updateMany: vi.fn() },
    episode: {
      upsert: vi.fn(async ({ create }: { create: { episodeNumber: number } }) => create.episodeNumber === 1 ? episode : create),
      update: vi.fn(async ({ data }: { data: object }) => Object.assign(episode, data)),
      findFirst: vi.fn().mockResolvedValue(episode),
    },
    episodeSourceVersion: {
      aggregate: vi.fn().mockResolvedValue({ _max: { version: null } }),
      create: vi.fn(async ({ data }: { data: object }) => Object.assign(source, data)),
      findUnique: vi.fn().mockResolvedValue(source),
    },
    novelCharacter: asset, novelLocation: asset, novelProp: asset,
    channel: { findMany: vi.fn().mockResolvedValue([]) },
    workflowRun: { count: vi.fn().mockResolvedValue(0) },
    storyboard: { create: vi.fn() }, storyClip: { create: vi.fn() },
    storyboardPanel: { create: vi.fn() }, voiceLine: { create: vi.fn() },
  };
  const committed = vi.fn();
  transaction.mockImplementation(async (callback: (client: typeof tx) => Promise<unknown>) => {
    const result = await callback(tx);
    committed();
    return result;
  });
  return { tx, row, episode, source, committed };
}

beforeEach(() => { transaction.mockReset(); });

describe("adopting a story package", () => {
  it("commits the active first episode before creating its shots and never adopts it twice", async () => {
    const { tx, episode, source, committed } = setup();
    const result = await adoptStoryPackage(input);
    expect(result).toMatchObject({ reused: false, production: "synced" });
    expect(episode.activeSourceId).toBe(source.id);
    expect(episode.novelText).toBe(source.content);
    expect(transaction).toHaveBeenCalledTimes(2);
    expect(committed.mock.invocationCallOrder[0]).toBeLessThan(tx.storyboard.create.mock.invocationCallOrder[0]);
    expect(tx.storyboard.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ episodeId: episode.id }),
    }));
    expect(tx.storyboardPanel.create).toHaveBeenCalled();
    await expect(adoptStoryPackage(input)).resolves.toEqual({
      adoption: result.adoption, reused: true, production: "unchanged",
    });
    expect(tx.episodeSourceVersion.create).toHaveBeenCalledTimes(1);
    expect(tx.storyboard.create).toHaveBeenCalledTimes(1);
  });

  it("keeps prior visual revisions when filling a missing profile field", async () => {
    const { tx, row } = setup();
    const previous = {
      version: 1, source: "manual", updatedAt: "2026-06-01T00:00:00.000Z",
      spec: { ...row.payload.storyPackage.characters[0].visualProfile, colorPalette: "手工配色", consistencyRules: [] },
    };
    const visualProfileJson = JSON.stringify({ ...previous, history: [{ ...previous, updatedAt: "2026-05-01T00:00:00.000Z" }] });
    tx.novelCharacter.upsert.mockResolvedValueOnce({ id: "character-1", visualProfileJson });
    await adoptStoryPackage(input);
    const { where, data } = tx.novelCharacter.update.mock.calls[0][0];
    expect(where).toEqual({ id: "character-1", visualProfileJson });
    const saved = JSON.parse(data.visualProfileJson);
    expect(saved.spec.colorPalette).toBe("手工配色");
    expect(saved.spec.consistencyRules.length).toBeGreaterThan(0);
    expect(saved.history).toHaveLength(2);
    expect(saved.history[0]).toMatchObject(previous);
  });

  it("preserves the approved package after a shot failure and supports the existing sync retry", async () => {
    const { tx, row, episode, source, committed } = setup();
    tx.storyboardPanel.create.mockRejectedValueOnce(new Error("shot unavailable"));
    const result = await adoptStoryPackage(input);
    expect(result).toMatchObject({ reused: false, production: "pending", warning: expect.stringContaining("分镜暂未同步") });
    expect(committed).toHaveBeenCalledTimes(1);
    expect(row.status).toBe("approved");
    expect(source.content).toContain("阿青");
    expect(episode.novelText).toBe(source.content);
    expect(episode.activeSourceId).toBe(source.id);
    await expect(syncAdoptedPackageProduction({
      userId: input.userId, projectId: input.projectId, episodeId: episode.id,
    })).resolves.toEqual({ synced: true });
    expect(tx.episodeSourceVersion.create).toHaveBeenCalledTimes(1);
  });

  it("keeps the user's active text, saving a separate version without seeding", async () => {
    const { tx, episode } = setup();
    episode.novelText = "手改正文";
    episode.activeSourceId = "personal-version";
    await expect(adoptStoryPackage(input)).resolves.toMatchObject({ production: "unchanged" });
    expect(tx.episodeSourceVersion.create).toHaveBeenCalledTimes(1);
    expect(tx.episode.update).not.toHaveBeenCalled();
    expect(tx.storyboard.create).not.toHaveBeenCalled();
    expect(transaction).toHaveBeenCalledTimes(1);
  });

  it("rechecks for manual work between the two transactions", async () => {
    const { tx, episode, committed } = setup();
    committed.mockImplementationOnce(() => { episode.clips.push("user-scene"); });
    await expect(adoptStoryPackage(input)).resolves.toMatchObject({ production: "unchanged" });
    expect(tx.storyboard.create).not.toHaveBeenCalled();
  });

  it("does not publish a pending result when adoption itself fails or access is denied", async () => {
    const { tx } = setup();
    tx.productionDeliverable.findFirst.mockResolvedValueOnce(null);
    await expect(adoptStoryPackage(input)).rejects.toThrow("策划包不存在");
    expect(tx.productionDeliverable.findFirst).toHaveBeenCalledWith({
      where: expect.objectContaining({ userId: input.userId, project: { userId: input.userId } }),
    });
    expect(tx.episodeSourceVersion.create).not.toHaveBeenCalled();
    expect(transaction).toHaveBeenCalledTimes(1);
  });
});
