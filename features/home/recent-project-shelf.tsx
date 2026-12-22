"use client";

import { ArrowUpRight, ChevronRight, Clapperboard, History } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import { buttonVariants } from "@/components/ui/button";
import { formatStudioDate } from "@/features/studio/i18n";
import { projectDestination } from "@/features/studio/workspace-position";
import { mediaAssetContentUrl } from "@/lib/media/public-media";
import { workspacePath } from "@/lib/projects/workspace-url";
import { cn } from "@/lib/utils";
import type { RecentProject } from "./recent-projects";
import styles from "./recent-projects.module.css";

type Episode = RecentProject["episodeSummaries"][number];
type Position = ReturnType<typeof projectDestination>;

const resumeActions = {
  writing: "继续写剧本",
  assets: "继续设计资产",
  storyboard: "继续画分镜",
  shots: "继续制作视频",
  audio: "继续制作声音",
  delivery: "继续导出",
};

export function recentDestination(project: RecentProject, position?: Position, chosen?: string) {
  const episodes = project.episodeSummaries;
  const remembered = episodes.find(item => item.episodeNumber === position?.episodeNumber);
  const episode = episodes.find(item => item.id === chosen) ?? remembered ?? episodes[0];
  const root = workspacePath(project.id);
  if (!episode) return { href: root, action: "创作第一集" };
  if (episode === remembered && position?.stage) {
    const action = position.canvas ? "返回画布"
      : position.stage === "shots" && position.image ? "继续制作首帧图"
      : resumeActions[position.stage];
    return { episode, href: root, action };
  }
  const query = new URLSearchParams({ ep: String(episode.episodeNumber), stage: "writing" });
  return { episode, href: root + "?" + query, action: "打开剧本" };
}

function ProjectCover({ project, episode, large = false }: { project: RecentProject; episode?: Episode; large?: boolean }) {
  const [failed, setFailed] = useState(false);
  const frame = !failed && episode?.frameId;
  const src = frame ? mediaAssetContentUrl(frame)
    : project.preset ? (large ? "/theater/" : "/art-styles/") + project.preset + ".webp" : null;
  return (
    <span className={styles.cover}>
      {src ? (
        <Image alt="" fill unoptimized src={src} onError={frame ? () => setFailed(true) : undefined} />
      ) : (
        <Clapperboard aria-hidden />
      )}
      {!frame && project.preset && <span className={styles.sample}>画风示例</span>}
    </span>
  );
}

function Episodes({ episodes, active, onChange }: {
  episodes: Episode[];
  active: Episode;
  onChange: (episodeId: string) => void;
}) {
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = list.current;
    const row = el?.querySelector<HTMLButtonElement>('[aria-pressed="true"]');
    if (!el || !row) return;
    if (row.offsetTop < el.scrollTop || row.offsetTop + row.offsetHeight > el.scrollTop + el.clientHeight) {
      el.scrollTop = row.offsetTop;
    }
  }, [active.id]);

  return (
    <div className={styles.episodes}>
      <h3>剧集</h3>
      <div ref={list} className={styles.list}>
        {episodes.map(item => (
          <button
            aria-pressed={item.id === active.id}
            className={styles.episode}
            key={item.id}
            type="button"
            onClick={() => onChange(item.id)}
          >
            <span>{String(item.episodeNumber).padStart(2, "0")}</span>
            <strong title={item.name}>{item.name}</strong>
            {item.shots > 0 && <small>{item.shots} 镜</small>}
          </button>
        ))}
      </div>
    </div>
  );
}

export function RecentProjectShelf({ userId, projects }: { userId: string; projects: RecentProject[] }) {
  const openProject = useRef<HTMLAnchorElement>(null);
  const [selection, setSelection] = useState<{ projectId: string; episodeId?: string }>({ projectId: projects[0].id });
  const [positions, setPositions] = useState<Record<string, Position>>({});
  useEffect(() => {
    setPositions(Object.fromEntries(projects.map(item => [item.id, projectDestination(userId, item)])));
  }, [projects, userId]);

  const project = projects.find(item => item.id === selection.projectId) ?? projects[0];
  const { episode, href, action } = recentDestination(project, positions[project.id], selection.episodeId);
  const hasList = episode && project.episodeSummaries.length > 1;
  const start = !episode?.frameId && project.preset === "chinese-ink";

  return (
    <section aria-label="继续创作" id="recent-projects" className={styles.section}>
      <div className={styles.top}>
        <div className={styles.hero} data-start={start}>
          <ProjectCover key={episode?.frameId ?? project.id} large project={project} episode={episode} />
          <div className={styles.copy} aria-live="polite">
            <div className={styles.date}>
              <History aria-hidden size={15} />
              {project.accessed ? "最近打开" : "项目更新"}
              <time dateTime={project.date}>
                {positions[project.id] ? formatStudioDate("zh-CN", project.date) : project.date.slice(0, 10)}
              </time>
            </div>
            <h2 title={project.name} data-long={project.name.length > 7}>{project.name}</h2>
            {episode && (
              <p>第 {episode.episodeNumber} 集 <span title={episode.name}>{episode.name}</span></p>
            )}
            <Link ref={openProject} className={cn(buttonVariants(), styles.action)} href={href} prefetch={false}>
              {action}<ArrowUpRight aria-hidden />
            </Link>
          </div>
        </div>
        {hasList && (
          <Episodes
            episodes={project.episodeSummaries}
            active={episode}
            onChange={episodeId => setSelection({ projectId: project.id, episodeId })}
          />
        )}
      </div>

      {projects.length > 1 && (
        <>
          <div className={styles.heading}>
            <h3>最近项目</h3>
            <Link href="/projects">全部项目 <ChevronRight aria-hidden size={16} /></Link>
          </div>
          <div className={styles.shelf}>
            {projects.filter(item => item.id !== project.id).map(item => {
              const current = recentDestination(item, positions[item.id]).episode;
              return (
                <button
                  key={item.id}
                  type="button"
                  className={styles.card}
                  onClick={() => {
                    setSelection({ projectId: item.id });
                    openProject.current?.focus();
                  }}
                >
                  <ProjectCover key={current?.frameId} episode={current} project={item} />
                  <strong title={item.name}>{item.name}</strong>
                  <span>
                    {current ? "第 " + current.episodeNumber + " 集" : "暂无剧集"}
                    {current && current.shots > 0 && " · " + current.shots + " 镜"}
                  </span>
                </button>
              );
            })}
          </div>
        </>
      )}
    </section>
  );
}
