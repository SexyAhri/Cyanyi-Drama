import { Prisma } from "@prisma/client";
import { attachSessionCookie, ensureAnonymousUser } from "@/lib/server/auth";
import { executeExtension, readExtension } from "@/lib/production/story-extension";
import { extensionAction } from "@/lib/production/story-extension-contract";
import { assertConfigurationScope, resolveProductionConfiguration } from "@/lib/production-configuration/store";
import { PROMPT_IDS } from "@/lib/prompts";

type Context = { params: Promise<{ projectId: string }> };
export const maxDuration = 300;

async function handle(request: Request, context: Context) {
  const { user, sessionId } = await ensureAnonymousUser();
  const owner = { projectId: (await context.params).projectId, userId: user.id };
  const reply = (data: unknown, status = 200) =>
    attachSessionCookie(Response.json(data, { status, headers: { "Cache-Control": "no-store" } }), sessionId);
  try {
    await assertConfigurationScope(owner.userId, { projectId: owner.projectId });
    const config = await resolveProductionConfiguration(owner.userId, { projectId: owner.projectId });
    const agent = config.agents[PROMPT_IDS.STUDIO_WORKFLOW_AGENT];
    if (agent?.contextScopes && !agent.contextScopes.includes("project_materials"))
      return reply({ message: "导演助手无权读取项目策划。" }, 403);
    if (agent?.contextScopes &&
      (!agent.contextScopes.includes("current_episode") || !agent.contextScopes.includes("character_assets")))
      return reply({ message: "续排需要读取剧集正文和人物设定。" }, 403);
    if (agent?.disabledOperations?.includes("start_story_package_generation"))
      return reply({ message: "当前导演助手设置已停用策划生成。" }, 403);
    if (request.method === "GET") return reply({ state: await readExtension(owner) });
    const parsed = extensionAction.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return reply({ message: "请检查集数、模型和大纲必填项。" }, 400);
    return reply(await executeExtension(owner, parsed.data));
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && ["P2002", "P2034"].includes(err.code))
      return reply({ message: "策划或剧集已更新，请刷新后重试。" }, 409);
    if (err instanceof Error && "status" in err && typeof err.status === "number" && err.status >= 400 && err.status < 500)
      return reply({ message: err.message }, err.status);
    return reply({ message: "续排请求未完成，请刷新核对候选与费用后再试。" }, 502);
  }
}

export { handle as GET, handle as POST };
