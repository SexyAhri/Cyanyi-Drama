import { Prisma } from "@prisma/client";
import type { ProjectAssetTarget } from "./project-asset-tasks";

type AssetTarget = {
  userId: string;
  projectId: string;
  targetType: ProjectAssetTarget;
  targetId: string;
};

export class AssetImageSkipped extends Error {
  constructor(readonly reason: "existing" | "active") {
    super(reason);
  }
}

const tables = {
  character: Prisma.sql`novel_characters`,
  location: Prisma.sql`novel_locations`,
  prop: Prisma.sql`novel_props`,
};

/** Lock the parent, not a generated candidate. Two shots can share the same asset. */
export async function lockMissingAssetImage(tx: Prisma.TransactionClient, input: AssetTarget) {
  const { userId, projectId, targetType, targetId } = input;
  const owned = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
    SELECT a.id FROM ${tables[targetType]} a JOIN projects p ON p.id = a.project_id
    WHERE a.id = ${targetId} AND a.project_id = ${projectId} AND p.user_id = ${userId}
    FOR UPDATE OF a
  `);
  if (!owned.length) throw new Error("目标资产不存在");
  const targets: Prisma.MediaTaskWhereInput[] = [{ targetType, targetId }];
  if (targetType === "prop") {
    const candidate = await tx.assetReference.findFirst({
      where: {
        projectId, entityType: "prop", entityId: targetId,
        mediaAsset: { kind: "image", url: { not: null }, task: { userId, projectId, status: "succeeded" } },
      },
      select: { id: true },
    });
    if (candidate) throw new AssetImageSkipped("existing");
  } else {
    const select = { id: true, imageAsset: { select: { url: true } } } as const;
    const candidates = targetType === "character"
      ? await tx.characterAppearance.findMany({ where: { characterId: targetId }, select })
      : await tx.locationImage.findMany({ where: { locationId: targetId }, select });
    if (candidates.some(candidate => candidate.imageAsset?.url)) throw new AssetImageSkipped("existing");
    targets.push({
      targetType: targetType === "character" ? "character_appearance" : "location_image",
      targetId: { in: candidates.map(candidate => candidate.id) },
    });
  }
  // The worker stores successful output before linking it. Stale results are
  // deliberately left unlinked and must not prevent a replacement.
  const task = await tx.mediaTask.findFirst({
    where: {
      userId, projectId, kind: "image", OR: targets,
      AND: {
        OR: [
          { status: { in: ["queued", "running"] } },
          {
            status: "succeeded",
            assets: { some: {
              kind: "image", url: { not: null },
              OR: [{ metadataJson: null }, { NOT: { metadataJson: { contains: '"productionConfigurationStale"' } } }],
            } },
          },
        ],
      },
    },
    select: { status: true },
  });
  if (task) throw new AssetImageSkipped(task.status === "succeeded" ? "existing" : "active");
}
