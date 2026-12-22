import { z } from "zod";
import { attachSessionCookie, ensureAnonymousUser } from "@/lib/server/auth";
import { productionGoals } from "@/lib/studio/director-production-contract";
import { loadDirectorProduction } from "@/lib/studio/director-production-plan";
import { prepareDirectorStep, productionError } from "@/lib/studio/director-production";

const scope = z.object({
  episodeId: z.string().min(1).max(200), goal: z.enum(productionGoals), locale: z.enum(["zh", "en"]),
});
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const review = scope.extend({ revision: digest, choiceId: z.string().min(1).max(300) });
const schema = z.discriminatedUnion("action", [
  scope.extend({ action: z.literal("plan") }).strict(),
  review.extend({ action: z.literal("preview") }).strict(),
  review.extend({ action: z.literal("submit"), approval: digest }).strict(),
]);

export async function POST(request: Request, context: { params: Promise<{ projectId: string }> }) {
  const { user, sessionId } = await ensureAnonymousUser();
  const { projectId } = await context.params;
  const reply = (body: unknown, status = 200) => attachSessionCookie(
    Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } }), sessionId);
  const input = schema.safeParse(await request.json().catch(() => null));
  if (!input.success) return reply({ message: "请检查目标集和制作设置。" }, 400);
  const { episodeId, goal, locale } = input.data;
  const owner = { userId: user.id, projectId, episodeId, goal, locale };
  try {
    if (input.data.action === "plan") return reply((await loadDirectorProduction(owner)).plan);
    const step = await prepareDirectorStep(owner, input.data);
    if (input.data.action === "preview") return reply(step.preview);
    return reply(await step.submit(), 202);
  } catch (error) {
    const { message, status } = productionError(error, locale);
    return reply({ message }, status);
  }
}
