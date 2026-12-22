import { attachSessionCookie, ensureAnonymousUser } from "@/lib/server/auth";
import { ProductionTaskError } from "@/lib/media/production-tasks";
import { createLocalRenderTask } from "@/lib/media/local-render-task";
import { normalizeRenderSpecification } from "@/lib/providers/local/render-spec";
import { prisma } from "@/lib/server/prisma";
import { z } from "zod";

const renderInput = z.object({
  quickClips: z.array(z.object({
    id: z.string().trim().min(1),
    assetId: z.string().trim().min(1),
  })).min(1).max(1000).optional(),
});

type Context = { params: Promise<{ projectId: string; episodeId: string }> };

export async function POST(request: Request, context: Context) {
  const { user, sessionId } = await ensureAnonymousUser();
  const { projectId, episodeId } = await context.params;
  const body = request.body === null ? {} : await request.json().catch(() => null);
  const parsed = renderInput.safeParse(body);
  if (!parsed.success)
    return attachSessionCookie(Response.json({ message: "请选择 1 至 1000 段已采用的视频" }, { status: 400 }), sessionId);
  const { quickClips } = parsed.data;
  let specification;
  try {
    specification = normalizeRenderSpecification(body);
  } catch (error) {
    return attachSessionCookie(
      Response.json(
        { message: error instanceof Error ? error.message : "渲染规格无效" },
        { status: 400 },
      ),
      sessionId,
    );
  }
  try {
    const task = await createLocalRenderTask({
      userId: user.id,
      projectId,
      episodeId,
      specification,
      quickClips,
    });
    if (!quickClips) await prisma.editorProject.updateMany({
      where: {
        episodeId,
        episode: { projectId, project: { userId: user.id } },
      },
      data: {
        renderStatus: "queued",
        renderTaskId: task.id,
        outputAssetId: null,
      },
    });
    return attachSessionCookie(Response.json({ task: { ...task, request: {} } }, { status: 202 }), sessionId);
  } catch (error) {
    if (error instanceof ProductionTaskError)
      return attachSessionCookie(Response.json({ message: error.message }, { status: error.status }), sessionId);
    throw error;
  }
}
