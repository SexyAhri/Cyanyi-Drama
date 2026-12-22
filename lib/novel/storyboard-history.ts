import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/server/prisma";

// Server-owned revisions are separate from the public deliverable catalog.
// Neither a client-supplied payload nor a posted set of asset IDs is restored.
export const STORYBOARD_REVISION = "storyboard_revision";
type Scope = { userId: string; projectId: string; episodeId: string };
type Transaction = Prisma.TransactionClient;

const include = {
  panels: {
    orderBy: { panelIndex: "asc" },
    include: {
      videoSegments: true,
      voiceLines: { select: { lineIndex: true, speaker: true, content: true } },
    },
  },
} satisfies Prisma.StoryboardInclude;

type SavedBoard = Prisma.StoryboardGetPayload<{ include: typeof include }>;

function revisionScope({ userId, projectId, episodeId }: Scope) {
  return {
    userId, projectId, episodeId, scopeType: "episode", scopeId: episodeId,
    deliverableType: STORYBOARD_REVISION, status: "archived",
  };
}

/** Called with the board version locked, in the same transaction as replacement. */
export async function archiveStoryboard(tx: Transaction, scope: Scope, editedPanelId?: string) {
  const { projectId, episodeId, userId } = scope;
  const board = await tx.storyboard.findFirst({
    where: { projectId, episodeId, project: { userId } }, include,
  });
  if (!board?.panels.length) return;
  await tx.productionDeliverable.create({
    data: {
      ...revisionScope(scope), id: randomUUID(), department: "previs",
      ...(editedPanelId ? { sourceRefs: { directorShot: editedPanelId } } : {}),
      title: String(board.panels.length), version: board.version,
      dependencyHash: board.sourceHash ?? board.id,
      payload: JSON.parse(JSON.stringify(board)) as Prisma.InputJsonValue,
    },
  });
}

export async function listStoryboardHistory(scope: Scope) {
  const rows = await prisma.productionDeliverable.findMany({
    where: { ...revisionScope(scope), project: { userId: scope.userId } },
    select: { id: true, version: true, title: true, createdAt: true },
    orderBy: { version: "desc" },
  });
  return rows.map(({ title, ...item }) => ({ ...item, shotCount: Number(title) }));
}

export class StoryboardRevisionError extends Error {}

export async function restoreStoryboard(scope: Scope, revisionId: string, expectedVersion: number) {
  const { userId, projectId, episodeId } = scope;
  return prisma.$transaction(async tx => {
    const revision = await tx.productionDeliverable.findFirst({
      where: { ...revisionScope(scope), id: revisionId, project: { userId } },
      select: { payload: true, version: true },
    });
    if (!revision) throw new StoryboardRevisionError("未找到本集分镜版本。");
    const board = revision.payload as unknown as SavedBoard;
    if (board.episodeId !== episodeId || board.projectId !== projectId ||
        board.version !== revision.version || !board.panels?.length)
      throw new StoryboardRevisionError("无法读取该分镜版本。");

    const locked = await tx.storyboard.updateMany({
      where: { id: board.id, projectId, episodeId, version: expectedVersion, project: { userId } },
      data: { version: { increment: 0 } },
    });
    if (!locked.count) throw new StoryboardRevisionError("分镜已更新，请刷新后再恢复。");
    if (await tx.mediaTask.count({ where: {
      userId, projectId, episodeId, targetType: "storyboard_panel",
      status: { in: ["queued", "running", "canceling"] },
    } })) throw new StoryboardRevisionError("本集正在生成镜头素材，请等任务结束后再恢复。");
    await archiveStoryboard(tx, scope);

    const clips = await tx.storyClip.findMany({ where: { projectId, episodeId }, select: { id: true } });
    const clipCounts = new Map(clips.map(({ id }) => [id, 0]));
    const ids = board.panels.flatMap(p => [
      p.imageAssetId, p.videoAssetId, p.lipSyncAssetId, ...p.videoSegments.map(s => s.videoAssetId),
    ]).filter((id): id is string => Boolean(id));
    const media = await tx.mediaAsset.findMany({
      where: { id: { in: ids }, task: { userId, projectId } }, select: { id: true },
    });
    const available = new Set(media.map(({ id }) => id));
    const keep = (id: string | null) => id && available.has(id) ? id : null;
    const segments: Prisma.StoryboardVideoSegmentCreateManyInput[] = [];
    const links: { panelId: string; lines: Prisma.VoiceLineWhereInput[] }[] = [];
    const panels = board.panels.map(({ videoSegments, voiceLines, ...panel }) => {
      if (voiceLines.length) links.push({ panelId: panel.id, lines: voiceLines });
      for (const segment of videoSegments)
        segments.push({ ...segment, panelId: panel.id, videoAssetId: keep(segment.videoAssetId) });
      const clipId = panel.clipId && clipCounts.has(panel.clipId) ? panel.clipId : null;
      if (clipId) clipCounts.set(clipId, clipCounts.get(clipId)! + 1);
      return {
        ...panel, storyboardId: board.id, clipId,
        clipPanelIndex: clipId ? panel.clipPanelIndex : null,
        videoAssetId: keep(panel.videoAssetId), imageAssetId: keep(panel.imageAssetId),
        lipSyncAssetId: keep(panel.lipSyncAssetId),
      };
    });
    // Deleting a panel releases its voice-line links, not the voice lines or audio.
    await tx.storyboardPanel.deleteMany({ where: { storyboardId: board.id } });
    await tx.storyboardPanel.createMany({ data: panels });
    if (segments.length) await tx.storyboardVideoSegment.createMany({ data: segments });
    for (const [id, shotCount] of clipCounts)
      await tx.storyClip.update({ where: { id }, data: { shotCount } });
    for (const { panelId, lines } of links) {
      await tx.voiceLine.updateMany({
        where: { episodeId, OR: lines }, data: { matchedPanelId: panelId },
      });
    }
    await tx.storyboard.update({
      where: { id: board.id },
      data: { version: { increment: 1 }, sourceHash: board.sourceHash, status: board.status },
    });
    return { shotCount: panels.length, missingAssets: new Set(ids.filter(id => !available.has(id))).size };
  }, { timeout: 15000 });
}
