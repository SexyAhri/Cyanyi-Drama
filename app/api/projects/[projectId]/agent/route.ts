import { studioProductionOptionsSchema } from "@/lib/studio/production-input";
import { createAgentEventStreamResponse } from "@/lib/agent/stream";
import {
  resolveStudioAgentApproval,
  runStudioAgent,
  StudioAgentError,
  type StudioAgentContext,
} from "@/lib/studio/agent-runtime";
import { attachSessionCookie, ensureAnonymousUser } from "@/lib/server/auth";

type Context = { params: Promise<{ projectId: string }> };

export const maxDuration = 300;

export async function POST(request: Request, context: Context) {
  const { user, sessionId } = await ensureAnonymousUser();
  const { projectId } = await context.params;
  const body = await readObject(request);
  const metadata = isRecord(body.metadata) ? body.metadata : {};
  try {
    const events =
      typeof body.approvalId === "string" &&
      (body.decision === "approved" || body.decision === "denied")
        ? resolveStudioAgentApproval({
            approvalId: body.approvalId,
            decision: body.decision,
            projectId,
            userId: user.id,
          })
        : await runStudioAgent({
            content: typeof body.content === "string" ? body.content : "",
            context: readStudioContext(body),
            modelSelection: readStudioAgentModel(metadata),
            productionOptions: readProductionOptions(metadata),
            conversation: readConversation(metadata.conversation),
            locale:
              body.locale === "en" || metadata.locale === "en" ? "en" : "zh-CN",
            projectId,
            userId: user.id,
          });
    return attachSessionCookie(
      createAgentEventStreamResponse(events),
      sessionId,
    );
  } catch (error) {
    const en = body.locale === "en" || metadata.locale === "en";
    const message = error instanceof Error ? error.message : "";
    const upstream = message.match(/^STRUCTURED_PROVIDER_FAILED:(\d{3}):/);
    const unavailable = upstream || /fetch failed|ECONNRESET|ETIMEDOUT|aborted|timed? ?out/i.test(message);
    const providerStatus = upstream ? " (HTTP " + upstream[1] + ")" : "";
    return attachSessionCookie(
      Response.json(
        { message: unavailable
          ? (en ? "The text model request failed" : "文本模型请求失败") + providerStatus
          : message || (en ? "Director request failed" : "导演助手请求失败") },
        { status: error instanceof StudioAgentError ? error.status : unavailable ? 502 : 500 },
      ),
      sessionId,
    );
  }
}

function readProductionOptions(metadata: Record<string, unknown>) {
  const result = studioProductionOptionsSchema.optional().safeParse(metadata.productionOptions);
  if (!result.success) {
    throw new StudioAgentError(metadata.locale === "en"
      ? "Invalid production options. Review the attached setup before resending."
      : "制作选项无效，请检查所附的剧本设定再发送。", 400);
  }
  return result.data;
}

function readStudioContext(body: Record<string, unknown>) {
  const metadata = isRecord(body.metadata) ? body.metadata : {};
  const context = isRecord(metadata.studioContext)
    ? metadata.studioContext
    : {};
  return context as StudioAgentContext;
}

function readStudioAgentModel(metadata: Record<string, unknown>) {
  const value = isRecord(metadata.studioAgentModel)
    ? metadata.studioAgentModel
    : null;
  return value &&
    typeof value.channelId === "string" &&
    typeof value.model === "string"
    ? { channelId: value.channelId, model: value.model }
    : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

async function readObject(request: Request) {
  try {
    const value: unknown = await request.json();
    return isRecord(value) ? value : {};
  } catch {
    return {};
  }
}

function readConversation(value: unknown): Array<{role: "user" | "assistant"; content: string}> {
  if (!Array.isArray(value)) return [];
  return value.slice(-12).flatMap(item => isRecord(item) && (item.role === "user" || item.role === "assistant") && typeof item.content === "string" ? [{ role: item.role as "user" | "assistant", content: item.content.slice(0, 4000) }] : []);
}
