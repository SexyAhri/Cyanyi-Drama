import { z } from "zod";
import { submitBatchItems } from "@/lib/media/batch-submission";
import { videoPromptOptionsSchema } from "@/lib/media/video-prompt-options";
import { enqueueWorkflowJob } from "@/lib/queue/workflow-queue";
import { attachSessionCookie, ensureAnonymousUser } from "@/lib/server/auth";
import { prisma } from "@/lib/server/prisma";
import { loadUserRuntimeSettings } from "@/lib/settings/runtime-store";
import { VIDEO_PROMPT_FILL_TARGET } from "@/lib/workflow/contract";
import { createOrReuseWorkflowRun } from "@/lib/workflow/store";

type Context = { params: Promise<{ projectId: string; episodeId: string }> };
const identifier = z.string().trim().min(1).max(200);
const bodySchema = z.object({
  panelIds: z.array(identifier).min(1).max(50),
  channelId: identifier,
  model: identifier,
  target: videoPromptOptionsSchema.shape.target,
  locale: z.enum(["en", "zh"]),
}).strict();

export async function POST(request: Request, context: Context) {
  const { user, sessionId } = await ensureAnonymousUser();
  const { projectId, episodeId } = await context.params;
  const reply = (body: unknown, status: number) => attachSessionCookie(Response.json(body, { status }), sessionId);
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return reply({ message: "补词请求无效" }, 400);
  const { panelIds, channelId, model, target, locale } = parsed.data;
  const ids = [...new Set(panelIds)];
  const panels = await prisma.storyboardPanel.findMany({
    where: { id: { in: ids }, storyboard: { projectId, episodeId, project: { userId: user.id } } },
    select: { id: true, videoPrompt: true, updatedAt: true },
    orderBy: { panelIndex: "asc" },
  });
  if (panels.length !== ids.length) return reply({ message: "镜头不存在或不属于本集" }, 404);
  const missing = panels.filter(panel => !panel.videoPrompt?.trim());
  if (!missing.length) return reply({ count: 0, skipped: panels.length, failures: [] }, 200);
  const runtime = await loadUserRuntimeSettings(user.id);
  const batch = await submitBatchItems(missing, async panel => {
    const input = {
      panelId: panel.id, channelId, model, locale, kind: "video", mode: "reference",
      videoOptions: { style: "timeline", operation: "redesign", ...(target && { target }) },
      fillAtRevision: panel.updatedAt.toISOString(),
    };
    const result = await createOrReuseWorkflowRun({
      id: `workflow_${crypto.randomUUID()}`, userId: user.id, projectId, episodeId,
      workflowType: "storyboard-prompt-design", targetType: VIDEO_PROMPT_FILL_TARGET, targetId: panel.id,
      input, maxAttempts: runtime.workflowStepMaxAttempts,
      steps: [{
        key: "fill_video_prompt", type: "design_storyboard_media_prompt", input,
        artifactTypes: ["storyboard.prompt-design", "storyboard.prompt-design.raw", "prompt.trace"],
        maxAttempts: runtime.workflowStepMaxAttempts,
      }],
    });
    if (!result) throw new Error(locale === "en" ? "Shot not found" : "镜头不存在");
    if (!result.reused) await enqueueWorkflowJob({
      runId: result.workflow.id, userId: user.id, projectId, maxAttempts: 1,
    });
    return result.workflow.id;
  });
  return reply({
    count: batch.results.length,
    skipped: panels.length - missing.length,
    ...(!batch.results.length && { message: batch.failures[0]?.message }),
    failures: batch.failures.map(({ item, message }) => ({ panelId: item.id, message })),
  }, batch.results.length ? 202 : 409);
}
