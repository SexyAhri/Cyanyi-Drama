import { getCurrentUser } from "@/lib/server/auth";
import { runtimeSettingsSchema } from "@/lib/settings/runtime-contract";
import {
  loadUserRuntimeSettings,
  saveUserRuntimeSettings,
} from "@/lib/settings/runtime-store";

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return Response.json({ message: "请先登录" }, { status: 401 });
  const settings = await loadUserRuntimeSettings(user.id);
  return Response.json({ settings });
}

export async function PUT(request: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ message: "请先登录" }, { status: 401 });
  const parsed = runtimeSettingsSchema.safeParse(await readJson(request));
  if (!parsed.success)
    return Response.json({ message: "运行设置格式不正确", issues: parsed.error.issues }, { status: 400 });
  const settings = await saveUserRuntimeSettings(user.id, parsed.data);
  return Response.json({ settings });
}

async function readJson(request: Request) {
  try {
    return (await request.json()) as unknown;
  } catch {
    return null;
  }
}
