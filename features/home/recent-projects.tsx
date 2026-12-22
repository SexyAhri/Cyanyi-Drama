import Link from "next/link";

import { buttonVariants } from "@/components/ui/button";
import { isProjectArtStyleId } from "@/lib/projects/art-style";
import { createProjectHref } from "@/lib/projects/creation-intent";
import { prisma } from "@/lib/server/prisma";
import { RecentProjectShelf } from "./recent-project-shelf";
import styles from "./recent-projects.module.css";

async function loadRecentProjects(userId: string) {
  const rows = await prisma.project.findMany({
    where: { userId },
    orderBy: { updatedAt: "desc" },
    take: 5,
    select: {
      id: true,
      name: true,
      updatedAt: true,
      lastAccessedAt: true,
      config: { select: { artStyle: true } },
      episodes: {
        orderBy: { episodeNumber: "asc" },
        select: {
          id: true,
          episodeNumber: true,
          name: true,
          storyboard: {
            select: {
              _count: { select: { panels: true } },
              panels: {
                where: { imageAsset: { task: { userId } } },
                orderBy: { panelIndex: "asc" },
                take: 1,
                select: { imageAssetId: true },
              },
            },
          },
        },
      },
    },
  });

  return rows.map(({ id, name, lastAccessedAt, updatedAt, config, episodes }) => ({
    id,
    name,
    accessed: Boolean(lastAccessedAt),
    date: (lastAccessedAt ?? updatedAt).toISOString(),
    preset: isProjectArtStyleId(config?.artStyle) ? config.artStyle : null,
    episodeSummaries: episodes.map(({ storyboard, ...episode }) => ({
      ...episode,
      shots: storyboard?._count.panels ?? 0,
      frameId: storyboard?.panels[0]?.imageAssetId ?? null,
    })),
  }));
}

export type RecentProject = Awaited<ReturnType<typeof loadRecentProjects>>[number];

export async function RecentProjects({ userId }: { userId: string }) {
  const projects = await loadRecentProjects(userId).catch(() => null);
  if (!projects) {
    return (
      <div role="alert" className={styles.notice}>
        最近项目暂时无法加载。
        <Link href="/projects">打开项目列表</Link>
      </div>
    );
  }
  if (!projects.length) {
    return (
      <section className={styles.empty}>
        <h2>还没有项目</h2>
        <div className="flex gap-3">
          <Link className={buttonVariants({ variant: "outline" })} href="/?view=styles">挑选画风</Link>
          <Link className={buttonVariants()} href={createProjectHref()}>新建项目</Link>
        </div>
      </section>
    );
  }
  return <RecentProjectShelf projects={projects} userId={userId} />;
}
