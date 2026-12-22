import { Prisma } from "@prisma/client";
import { BillingError } from "@/lib/billing/errors";
import { AdminRequiredError, requireAdmin } from "@/lib/server/auth";

export async function modelAdminRequest(run: (adminId: string) => Promise<unknown>) {
  const headers = { "Cache-Control": "private, no-store" };
  try {
    const admin = await requireAdmin();
    return Response.json(await run(admin.id), { headers });
  } catch (error) {
    if (error instanceof AdminRequiredError)
      return Response.json({ message: "仅管理员可以管理渠道和模型。" }, { status: 403, headers });
    if (error instanceof BillingError)
      return Response.json({ message: error.message }, { status: error.status, headers });
    if (error instanceof Prisma.PrismaClientKnownRequestError && ["P2002", "P2003", "P2025", "P2034"].includes(error.code))
      return Response.json({ message: "数据已变化，请刷新后重试。" }, { status: 409, headers });
    console.error("Model administration request failed", error instanceof Prisma.PrismaClientKnownRequestError ? error.code : error);
    return Response.json({ message: "暂时无法完成操作，请稍后重试。" }, { status: 500, headers });
  }
}
