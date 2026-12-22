import { attachSessionCookie, ensureAnonymousUser } from "@/lib/server/auth";
import {
  previewStoryboardPanelPrompt,
  ProjectAssetTaskError,
} from "@/lib/media/project-asset-tasks";
import { loadProjectMediaDefaults } from "@/lib/settings/runtime-store";
import { productionRequestOptionsSchema, productionRequestErrorStatus } from "@/lib/production-configuration/execution";

type Context = {
  params: Promise<{ projectId: string; episodeId: string; panelId: string }>;
};

export async function POST(request: Request, context: Context) {
  const { user, sessionId } = await ensureAnonymousUser();
  const { projectId, episodeId, panelId } = await context.params;
  const body = await readObject(request);
  const kind = body.kind === "video" ? "video" : "image";
  const mode = body.mode === "first-last" ? "first-last" : "reference";
  try {
    const mediaDefaults = await loadProjectMediaDefaults(user.id, projectId);
    const preview = await previewStoryboardPanelPrompt({
      ...productionRequestOptionsSchema.parse(body),
      userId: user.id,
      projectId,
      episodeId,
      panelId,
      kind,
      mode,
      prompt: stringValue(body.prompt) || undefined,
      lastFramePanelId: stringValue(body.lastFramePanelId) || undefined,
      ratio: stringValue(body.ratio) || undefined,
      resolution: stringValue(body.resolution) || undefined,
      duration: stringValue(body.duration) || undefined,
      channelId: stringValue(body.channelId) || undefined,
      model: stringValue(body.model) || undefined,
      mediaDefaults,
    });
    return attachSessionCookie(Response.json({ preview }), sessionId);
  } catch (error) {
    const configurationStatus = productionRequestErrorStatus(error);
    if (configurationStatus) return attachSessionCookie(Response.json({ message: error instanceof Error ? error.message : "配置无效" }, { status: configurationStatus }), sessionId);
    if (error instanceof ProjectAssetTaskError)
      return attachSessionCookie(
        Response.json({ message: error.message }, { status: error.status }),
        sessionId,
      );
    throw error;
  }
}

function stringValue(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

async function readObject(request: Request) {
  try {
    const value: unknown = await request.json();
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}
