import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { ProjectsPage } from "@/features/studio/components/projects-page";
import { getProjectCreationIntent, projectLoginHref } from "@/lib/projects/creation-intent";
import { getCurrentUser } from "@/lib/server/auth";

export const metadata: Metadata = {
  title: "Projects · Cyanyi Drama",
};

export default async function ProjectsRoute({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [user, params] = await Promise.all([getCurrentUser(), searchParams]);
  const creationIntent = getProjectCreationIntent(params);
  if (!user || user.anonymous) redirect(projectLoginHref(creationIntent));
  return <ProjectsPage user={user} creationIntent={creationIntent} />;
}
