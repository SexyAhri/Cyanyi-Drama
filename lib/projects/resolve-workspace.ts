import { prisma } from "@/lib/server/prisma";
import { workspacePath } from "./workspace-url";

export async function resolveWorkspaceProjectId(userId: string, routeId: string) {
  const code = /^p-([0-9a-f]{8})([0-9a-f]{4})$/.exec(routeId);
  const id = code ? { startsWith: `${code[1]}-${code[2]}-` } : routeId;
  const matches = await prisma.project.findMany({
    where: { userId, id },
    select: { id: true },
    take: 2,
  });
  if (matches.length !== 1) return null;
  const projectId = matches[0].id;
  if (code && workspacePath(projectId) !== `/projects/${routeId}`) return null;
  return projectId;
}
