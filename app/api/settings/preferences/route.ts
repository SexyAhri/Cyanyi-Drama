import { getCurrentUser } from "@/lib/server/auth";
import { preferencePatch } from "@/lib/settings/creative-preferences";
import { loadCreativePreferences, PreferenceError, saveCreativePreferences } from "@/lib/settings/creative-store";

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return Response.json({ message: "请先登录" }, { status: 401 });
  const preferences = await loadCreativePreferences(user.id);
  return Response.json({ preferences }, { headers: { "Cache-Control": "private, no-store" } });
}

export async function PATCH(request: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ message: "请先登录" }, { status: 401 });
  const parsed = preferencePatch.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ message: "请检查创作参数和模型选择。" }, { status: 400 });
  try {
    const preferences = await saveCreativePreferences(user.id, parsed.data);
    return Response.json({ preferences });
  } catch (error) {
    if (!(error instanceof PreferenceError)) throw error;
    return Response.json({ message: error.message }, { status: 400 });
  }
}
