import { attachSessionCookie, ensureAnonymousUser } from "@/lib/server/auth";
import { readFirstEpisodeDraft } from "@/lib/workflow/first-episode-draft";

type Context = { params: Promise<{ projectId: string; runId: string }> };

export async function GET(_request: Request, context: Context) {
  const { user, sessionId } = await ensureAnonymousUser();
  const { projectId, runId } = await context.params;
  const text = await readFirstEpisodeDraft(user.id, projectId, runId);
  return attachSessionCookie(
    new Response(text, {
      status: text ? 200 : 404,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    }),
    sessionId,
  );
}
