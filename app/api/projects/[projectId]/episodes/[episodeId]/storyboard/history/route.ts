import { attachSessionCookie, ensureAnonymousUser } from "@/lib/server/auth";
import { listStoryboardHistory, restoreStoryboard, StoryboardRevisionError } from "@/lib/novel/storyboard-history";

type Context = { params: Promise<{ projectId: string; episodeId: string }> };

export async function GET(_request: Request, context: Context) {
  const { user, sessionId } = await ensureAnonymousUser();
  const revisions = await listStoryboardHistory({ ...await context.params, userId: user.id });
  return attachSessionCookie(Response.json({ revisions }), sessionId);
}

export async function POST(request: Request, context: Context) {
  const { user, sessionId } = await ensureAnonymousUser();
  const body = await request.json().catch(() => null);
  if (typeof body?.revisionId !== "string" || !Number.isSafeInteger(body.expectedVersion) || body.expectedVersion < 1)
    return attachSessionCookie(Response.json({ message: "分镜版本无效。" }, { status: 400 }), sessionId);
  try {
    const result = await restoreStoryboard({ ...await context.params, userId: user.id }, body.revisionId, body.expectedVersion);
    return attachSessionCookie(Response.json(result), sessionId);
  } catch (error) {
    if (error instanceof StoryboardRevisionError)
      return attachSessionCookie(Response.json({ message: error.message }, { status: 409 }), sessionId);
    throw error;
  }
}
