import { attachSessionCookie, ensureAnonymousUser } from "@/lib/server/auth";
import { readStoryProgress } from "@/lib/workflow/story-progress";

type Context = { params: Promise<{ projectId: string; runId: string }> };

export async function GET(request: Request, context: Context) {
  const { user, sessionId } = await ensureAnonymousUser();
  const { projectId, runId } = await context.params;
  const locale = new URL(request.url).searchParams.get("locale") === "en" ? "en" : "zh";
  const progress = await readStoryProgress(user.id, projectId, runId, locale);
  return attachSessionCookie(
    Response.json(progress, {
      status: progress ? 200 : 404,
      headers: { "Cache-Control": "private, no-store" },
    }),
    sessionId,
  );
}
