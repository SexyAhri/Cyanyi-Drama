import { listUsageRecords } from "@/lib/billing/usage-records-store";
import { getCurrentUser } from "@/lib/server/auth";

export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ message: "请先登录" }, { status: 401 });
  const result = await listUsageRecords(
    new URL(request.url).searchParams,
    user.id,
  );
  return Response.json(result);
}
