import { getCurrentUser } from "@/lib/server/auth";
import { BillingError } from "@/lib/billing/errors";
import { loadContinuity, runContinuity } from "@/lib/studio/director-continuity";
import { continuityAction, ContinuityError } from "@/lib/studio/director-continuity-contract";

type Context = { params: Promise<{ projectId: string }> };
export const maxDuration = 300;
async function handle(request: Request, context: Context) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ message: "请先登录。" }, { status: 401 });
  const owner = { userId: user.id, projectId: (await context.params).projectId };
  try {
    if (request.method === "GET")
      return Response.json(await loadContinuity(owner), { headers: { "Cache-Control": "private, no-store" } });
    const body = continuityAction.safeParse(await request.json().catch(() => null));
    if (!body.success) return Response.json({ message: "请检查所选剧集、模型和改稿内容。" }, { status: 400 });
    return Response.json(await runContinuity(owner, body.data));
  } catch (error) {
    if (error instanceof ContinuityError || error instanceof BillingError)
      return Response.json({ message: error.message }, { status: error.status });
    if (error && typeof error === "object" && "code" in error && ["P2002", "P2034"].includes(String(error.code)))
      return Response.json({ message: "生产稿或任务状态已有变动，请刷新后再试。" }, { status: 409 });
    return Response.json({ message: "检查未完成，请核对模型渠道、定价和余额或缩小集数后重试。" }, { status: 502 });
  }
}

export const GET = handle;
export const POST = handle;
