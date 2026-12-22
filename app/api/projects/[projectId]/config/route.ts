import type { Prisma } from "@prisma/client";
import { getCurrentUser } from "@/lib/server/auth";
import { z } from "zod";
import { preferencePatch } from "@/lib/settings/creative-preferences";
import { PreferenceError, validatePreferenceModels } from "@/lib/settings/creative-store";
import { prisma } from "@/lib/server/prisma";
import { getProject } from "@/lib/projects/queries";

type RouteContext = { params: Promise<{ projectId: string }> };
const projectPatch = preferencePatch.extend({
  workflowMode: z.string().optional(),
  globalAssetText: z.string().nullable().optional(),
  capabilityOverrides: z.record(z.string(), z.unknown()).refine(
    overrides => !Object.hasOwn(overrides, "lipSyncModel"),
  ).nullable().optional(),
});

export async function GET(_request: Request, context: RouteContext) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ message: "请先登录" }, { status: 401 });
  const { projectId } = await context.params;
  const project = await getProject(user.id, projectId, { touch: false });
  if (!project) return Response.json({ message: "项目不存在" }, { status: 404 });
  return Response.json({ config: project.config });
}

export async function PATCH(request: Request, context: RouteContext) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ message: "请先登录" }, { status: 401 });
  const { projectId } = await context.params;
  const existing = await getProject(user.id, projectId, { touch: false });
  const fail = (message: string, status = 400) =>
    Response.json({ message }, { status });
  if (!existing) return fail("项目不存在", 404);
  const result = projectPatch.safeParse(await request.json().catch(() => null));
  if (!result.success) return fail("请检查所选模型、画风、比例、分辨率、语速或单集时长（60–180 秒）。");
  const { workflowMode, globalAssetText, capabilityOverrides, ...patch } = result.data;
  try {
    const { lipSyncModel, ...settings } = await validatePreferenceModels(user.id, patch);
    const data: Prisma.ProjectConfigUpdateInput = { ...settings, workflowMode, globalAssetText };
    if (lipSyncModel !== undefined || capabilityOverrides !== undefined) {
      const overrides = { ...(capabilityOverrides === undefined ? existing.config.capabilityOverrides : capabilityOverrides) };
      const lip = lipSyncModel === undefined ? existing.config.lipSyncModel : lipSyncModel;
      if (lip) overrides.lipSyncModel = lip;
      else delete overrides.lipSyncModel;
      data.capabilityOverridesJson = Object.keys(overrides).length ? JSON.stringify(overrides) : null;
    }
    await prisma.projectConfig.update({ where: { projectId }, data });
  } catch (error) {
    if (!(error instanceof PreferenceError)) throw error;
    return fail(error.message);
  }
  const project = await getProject(user.id, projectId, { touch: false });
  return Response.json({ project, config: project?.config });
}
