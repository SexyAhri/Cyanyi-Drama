import type { StoryboardPromptDesignDetails } from "@/lib/novel/domain-types";
import { prisma } from "@/lib/server/prisma";

export async function fillMissingVideoPrompt(input: {
  userId: string; projectId: string; episodeId: string; panelId: string;
  updatedAt: string; prompt: string; details: StoryboardPromptDesignDetails;
}) {
  return prisma.$transaction(async tx => {
    const board = await tx.storyboard.updateMany({
      where: { projectId: input.projectId, episodeId: input.episodeId, project: { userId: input.userId } },
      data: { version: { increment: 0 } },
    });
    if (!board.count) return false;
    const panel = await tx.storyboardPanel.findFirst({
      where: { id: input.panelId, storyboard: { projectId: input.projectId, episodeId: input.episodeId } },
      select: { videoPrompt: true, updatedAt: true },
    });
    if (!panel || panel.videoPrompt?.trim() || panel.updatedAt.toISOString() !== input.updatedAt) return false;
    const written = await tx.storyboardPanel.updateMany({
      where: { id: input.panelId, updatedAt: panel.updatedAt },
      data: { videoPrompt: input.prompt, videoPromptDesignJson: JSON.stringify(input.details) },
    });
    if (!written.count) return false;
    await tx.storyboard.update({ where: { episodeId: input.episodeId }, data: { version: { increment: 1 } } });
    return true;
  });
}
