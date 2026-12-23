import type { Prisma } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";
import { lockMissingAssetImage } from "./missing-asset-image";

const target = { userId: "owner", projectId: "project", targetId: "asset", targetType: "prop" as const };

function database() {
  const db = {
    $queryRaw: vi.fn().mockResolvedValue([{ id: "asset" }]),
    assetReference: { findFirst: vi.fn().mockResolvedValue(null) },
    characterAppearance: { findMany: vi.fn().mockResolvedValue([{ id: "appearance", imageAsset: null }]) },
    locationImage: { findMany: vi.fn().mockResolvedValue([{ id: "location-image", imageAsset: null }]) },
    mediaTask: { findFirst: vi.fn().mockResolvedValue(null) },
  };
  return { db, tx: db as unknown as Prisma.TransactionClient };
}

describe("missing image guard", () => {
  it("checks scope and locks the shared parent before reading its candidates", async () => {
    const { db, tx } = database();
    db.$queryRaw.mockResolvedValue([]);
    await expect(lockMissingAssetImage(tx, target)).rejects.toThrow("目标资产不存在");
    const query = db.$queryRaw.mock.calls[0][0];
    expect(query.sql).toContain("FOR UPDATE OF a");
    expect(query.values).toEqual(["asset", "project", "owner"]);
    expect(db.assetReference.findFirst).not.toHaveBeenCalled();
    expect(db.mediaTask.findFirst).not.toHaveBeenCalled();
  });

  it.each(["character", "location", "prop"] as const)("skips unselected %s candidates", async targetType => {
    const { db, tx } = database();
    const candidate = { id: "image", imageAsset: { url: "/candidate" } };
    db.assetReference.findFirst.mockResolvedValue(candidate);
    db.characterAppearance.findMany.mockResolvedValue([candidate]);
    db.locationImage.findMany.mockResolvedValue([candidate]);
    await expect(lockMissingAssetImage(tx, { ...target, targetType })).rejects.toMatchObject({ reason: "existing" });
    expect(db.mediaTask.findFirst).not.toHaveBeenCalled();
  });

  it.each([
    ["character", "character_appearance", "appearance"],
    ["location", "location_image", "location-image"],
  ] as const)("matches every active child task of %s and permits a new attempt after failure", async (targetType, childType, childId) => {
    const { db, tx } = database();
    db.mediaTask.findFirst.mockResolvedValueOnce({ status: "running" });
    await expect(lockMissingAssetImage(tx, { ...target, targetType })).rejects.toMatchObject({ reason: "active" });
    const { where } = db.mediaTask.findFirst.mock.calls[0][0];
    expect(where).toMatchObject({ userId: "owner", projectId: "project", kind: "image" });
    expect(where.OR).toContainEqual({ targetType: childType, targetId: { in: [childId] } });
    expect(where.AND.OR[0].status.in).toEqual(["queued", "running"]);
    await expect(lockMissingAssetImage(tx, { ...target, targetType })).resolves.toBeUndefined();
  });

  it("checks pending links for completed output while excluding stale results", async () => {
    const { db, tx } = database();
    db.mediaTask.findFirst.mockResolvedValueOnce({ status: "succeeded" });
    await expect(lockMissingAssetImage(tx, target)).rejects.toMatchObject({ reason: "existing" });
    expect(db.mediaTask.findFirst.mock.calls[0][0].where.AND.OR[1].assets.some.OR).toEqual([
      { metadataJson: null }, { NOT: { metadataJson: { contains: '"productionConfigurationStale"' } } },
    ]);
  });
});
