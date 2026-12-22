import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";

import { WorkspacePage } from "@/features/studio/components/workspace-page";
import { resolveWorkspaceProjectId } from "@/lib/projects/resolve-workspace";
import { workspaceLoginHref } from "@/lib/projects/workspace-url";
import { getCurrentUser } from "@/lib/server/auth";

export const metadata: Metadata = {
  title: "Workspace · Cyanyi Drama",
};

export default async function ProjectWorkspaceRoute({
  params,
  searchParams,
}: {
  params: Promise<{ projectId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ projectId: routeId }, user] = await Promise.all([params, getCurrentUser()]);
  if (!user || user.anonymous) {
    redirect(workspaceLoginHref(routeId, await searchParams));
  }
  const projectId = await resolveWorkspaceProjectId(user.id, routeId);
  if (!projectId) notFound();
  return (
    <Suspense fallback={<WorkspaceRouteFallback />}>
      <WorkspacePage projectId={projectId} user={user} />
    </Suspense>
  );
}

function WorkspaceRouteFallback() {
  return <div className="h-dvh bg-background" />;
}
