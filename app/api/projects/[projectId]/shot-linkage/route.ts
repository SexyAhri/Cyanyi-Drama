import { resolveProductionConfiguration } from "@/lib/production-configuration/store";
import { PROMPT_IDS } from "@/lib/prompts";
import { getCurrentUser } from "@/lib/server/auth";
import { applyLinkage, LinkageError, linkageAction, linkageTarget, previewLinkage } from "@/lib/studio/shot-linkage";

async function checkDirector(owner: { userId: string; projectId: string }, write: boolean) {
  const config = await resolveProductionConfiguration(owner.userId, owner);
  const agent = config.agents[PROMPT_IDS.STUDIO_WORKFLOW_AGENT];
  if (agent?.contextScopes && ["current_episode", "project_materials", "character_assets"].some(
    scope => !agent.contextScopes?.some(current => current === scope)))
    throw new LinkageError("请先允许导演助手读取剧集、项目资料和角色资产。", 403);
  if (write && agent?.disabledOperations?.includes("start_storyboard_generation"))
    throw new LinkageError("导演助手已停用分镜修改。", 403);
}

async function handle(request: Request, context: { params: Promise<{ projectId: string }> }) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ message: "请先登录。" }, { status: 401 });
  const owner = { userId: user.id, projectId: (await context.params).projectId };
  try {
    if (request.method === "GET") {
      const params = new URL(request.url).searchParams;
      if (params.get("director") === "1") {
        await checkDirector(owner, false);
        params.delete("director");
      }
      const target = linkageTarget.optional().safeParse(params.size ? Object.fromEntries(params) : undefined);
      if (!target.success) return Response.json({ message: "请检查所选资产。" }, { status: 400 });
      return Response.json(await previewLinkage(owner, target.data), { headers: { "Cache-Control": "private, no-store" } });
    }
    const action = linkageAction.safeParse(await request.json().catch(() => null));
    if (!action.success) return Response.json({ message: "请检查同步范围和所选镜头。" }, { status: 400 });
    if (action.data.director) await checkDirector(owner, true);
    return Response.json(await applyLinkage(owner, action.data));
  } catch (error) {
    if (error instanceof LinkageError) return Response.json({ message: error.message }, { status: error.status });
    if (error && typeof error === "object" && "code" in error && ["P2034", "P2002"].includes(String(error.code)))
      return Response.json({ message: "制作内容已更新，请刷新预览。" }, { status: 409 });
    return Response.json({ message: "无法完成镜头核对，请稍后重试。" }, { status: 500 });
  }
}
export const GET = handle;
export const POST = handle;
