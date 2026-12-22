import { AdminRequiredError, requireAdmin, getCurrentUser } from "@/lib/server/auth";
import { accessibleChannelWhere } from "@/lib/server/channel-access";
import { prisma } from "@/lib/server/prisma";
import { CatalogError } from "@/lib/model-catalog/contract";
import { listCatalogModels, saveCatalogModel } from "@/lib/model-catalog/service";

export async function GET() {
  try {
    const user = await getCurrentUser();
    if (!user || user.anonymous) return Response.json({ message: "请先登录" }, { status: 401 });
    const models = await listCatalogModels(user.role === "ADMIN" ? user.id : undefined);
    if (user.role === "ADMIN") return Response.json({ models });
    const bindings = await prisma.providerModel.findMany({ where: { selected: true, channel: accessibleChannelWhere(user.id) }, select: { catalogModelId: true } });
    const allowed = new Set(bindings.map(value => value.catalogModelId));
    return Response.json({ models: models.filter(model => model.enabled && allowed.has(model.id)).map(model => ({ id: model.id, key: model.key, name: model.name, capabilities: model.capabilities, enabled: model.enabled, version: model.version })) });
  } catch (error) { return catalogErrorResponse(error); }
}

export async function PUT(request: Request) {
  try {
    await requireAdmin();
    return Response.json({ model: await saveCatalogModel(await request.json()) });
  } catch (error) { return catalogErrorResponse(error); }
}

function catalogErrorResponse(error: unknown) {
  const status = error instanceof AdminRequiredError ? 403 : error instanceof CatalogError ? error.status : error instanceof SyntaxError ? 400 : 500;
  return Response.json({ message: error instanceof Error ? error.message : "模型目录操作失败" }, { status });
}
