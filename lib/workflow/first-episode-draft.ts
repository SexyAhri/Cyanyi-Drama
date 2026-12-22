import type { Prisma } from "@prisma/client";
import { z } from "zod";

import { StoryPackageSchema } from "@/lib/production/story-package-contract";
import { prisma } from "@/lib/server/prisma";

const episode = StoryPackageSchema.shape.firstEpisode;
const draft = z.object({
  data: z.object({
    firstEpisode: z.object({
      title: episode.shape.title,
      scenes: z.array(episode.shape.scenes.element.pick({
        sceneNumber: true,
        heading: true,
        action: true,
        dialogue: true,
      })).min(1),
    }),
  }),
});

function draftScope(
  userId: string,
  projectId: string,
  runId: string | { in: string[] },
): Prisma.WorkflowArtifactWhereInput {
  return {
    runId,
    artifactType: "story-package.phase",
    run: { userId, projectId, project: { userId }, workflowType: "story-package-generation", status: "failed" },
    step: { runId, stepType: "generate_story_package" },
    // Only the dramatic draft contains a numbered scene list. Plans, assets and
    // single-scene designs share its artifact type.
    payload: { path: ["data", "firstEpisode", "scenes", "0", "sceneNumber"], equals: 1 },
  };
}

export async function findFirstEpisodeDraftRuns(
  userId: string,
  projectId: string,
  runs: { id: string; workflowType: string; status: string }[],
) {
  const ids = runs
    .filter((run) => run.workflowType === "story-package-generation" && run.status === "failed")
    .map((run) => run.id);
  if (!ids.length) return new Set<string>();
  const matches = await prisma.workflowArtifact.findMany({
    where: draftScope(userId, projectId, { in: ids }),
    select: { runId: true },
  });
  return new Set(matches.map(({ runId }) => runId));
}

export async function readFirstEpisodeDraft(userId: string, projectId: string, runId: string) {
  const artifact = await prisma.workflowArtifact.findFirst({
    where: draftScope(userId, projectId, runId),
    orderBy: { createdAt: "desc" },
    select: { payload: true },
  });
  const parsed = draft.safeParse(artifact?.payload);
  if (!parsed.success) return null;
  const { title, scenes } = parsed.data.data.firstEpisode;
  return [
    title,
    ...scenes.map((scene) => [
      `${scene.sceneNumber}. ${scene.heading}`,
      scene.action,
      ...scene.dialogue.map(({ speaker, line }) => `${speaker}：${line}`),
    ].join("\n")),
  ].join("\n\n");
}
