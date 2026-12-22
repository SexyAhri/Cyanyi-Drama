import { getCurrentUser } from "@/lib/server/auth";
import { BillingError } from "@/lib/billing/errors";
import { directShot } from "@/lib/studio/director-shot";
import { shotAction, ShotEditError } from "@/lib/studio/director-shot-contract";

export async function POST(request: Request, context: { params: Promise<{ projectId: string }> }) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ message: "请先登录。" }, { status: 401 });
  const action = shotAction.safeParse(await request.json().catch(() => null));
  if (!action.success) return Response.json({ message: "请检查镜头和改稿内容。" }, { status: 400 });
  try {
    return Response.json(await directShot(user.id, (await context.params).projectId, action.data));
  } catch (error) {
    if (error instanceof ShotEditError || error instanceof BillingError)
      return Response.json({ message: error.message }, { status: error.status });
    return Response.json({ message: "镜头调整未完成，请重新加载并核对模型与余额。" }, { status: 502 });
  }
}
