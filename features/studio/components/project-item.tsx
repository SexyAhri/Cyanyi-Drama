"use client";

import {
  AlertTriangle,
  ArrowUpRight,
  Clapperboard,
  Clock3,
  Film,
  Layers3,
  LoaderCircle,
  MoreHorizontal,
  Palette,
  Trash2,
} from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogMedia,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { getProjectArtStyleLabel } from "@/lib/projects/art-style";
import type { ProjectRecord } from "@/lib/projects/types";
import { cn } from "@/lib/utils";

import { formatStudioDate, getStageCopy, getStudioCopy } from "../i18n";
import { forgetPosition, projectDestination } from "../workspace-position";
import type { StudioLocale, StudioStageStatus } from "../types";
import { StatusIndicator } from "./status-indicator";

export function ProjectItem({
  userId,
  locale,
  onDelete,
  project,
  view,
}: {
  userId: string;
  locale: StudioLocale;
  onDelete: (projectId: string) => Promise<void>;
  project: ProjectRecord;
  view: "grid" | "list";
}) {
  const copy = getStudioCopy(locale);
  const status = runStatus(project.latestWorkflow?.status);
  const updatedAt = project.latestWorkflow?.updatedAt ?? project.updatedAt;
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const { href, stage, episodeNumber, canvas, image } = projectDestination(userId, project);
  const en = locale === "en";
  const shots = project.episodeSummaries?.reduce((count, episode) => count + episode.shots, 0);
  const section = canvas ? en ? "Canvas" : "画布"
    : stage === "shots" ? image ? en ? "Frames" : "首帧图" : en ? "Video" : "视频制作"
    : stage ? getStageCopy(locale, stage).short : "";
  const resume = episodeNumber && section
    ? (en ? `Resume Ep. ${episodeNumber}` : `继续第 ${episodeNumber} 集`) + " · " + section
    : null;
  const artStyleLabel = getProjectArtStyleLabel(project.config.artStyle, locale);

  async function handleDelete() {
    setIsDeleting(true);
    try {
      await onDelete(project.id);
      forgetPosition(userId, project.id);
      setDeleteOpen(false);
      toast.success(copy.projectDeleted);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : copy.loadFailed);
    } finally {
      setIsDeleting(false);
    }
  }

  return (
    <>
      <article
        className={cn(
          "relative min-w-0 overflow-hidden rounded-lg border bg-card text-card-foreground transition-colors hover:border-primary/45 focus-within:border-ring",
          view === "list" && "sm:min-h-28",
        )}
      >
        <Link
          aria-label={[`${copy.openProject} ${project.name}`, resume].filter(Boolean).join(" · ")}
          className={cn(
            "group flex h-full flex-col gap-3 p-4 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
            view === "list" &&
              "lg:grid lg:grid-cols-[minmax(15rem,1fr)_minmax(14rem,0.8fr)_auto] lg:items-center lg:gap-6 lg:pr-14",
          )}
          href={href}
        >
          <div className={cn("flex min-w-0 items-start gap-3 pr-10", view === "list" && "lg:pr-0")}>
            <div className="flex size-10 shrink-0 items-center justify-center rounded-md bg-accent text-primary transition-colors group-hover:bg-primary group-hover:text-primary-foreground group-focus-visible:bg-primary group-focus-visible:text-primary-foreground">
              <Clapperboard className="size-4" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex min-w-0 items-center gap-2">
                <h2 className="truncate text-sm font-semibold leading-5" title={project.name}>
                  {project.name}
                </h2>
                {!resume && <ArrowUpRight className="size-3.5 shrink-0 text-primary opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" />}
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted-foreground">
                {project.latestWorkflow && <>
                  <span>{en ? "Last task" : "上次任务"}</span>
                  <StatusIndicator locale={locale} status={status} />
                  <span aria-hidden="true">·</span>
                </>}
                <span>{project.config.videoRatio}</span>
                <span aria-hidden="true">·</span>
                <span>{project.config.videoResolution}</span>
              </div>
            </div>
          </div>

          <div
            className={cn(
              "min-w-0 space-y-1",
              view === "list" && "lg:border-l lg:py-1 lg:pl-6",
            )}
          >
            {project.description && (
              <p className="line-clamp-2 text-xs leading-5 text-muted-foreground">
                {project.description}
              </p>
            )}
            <p className="flex min-w-0 items-center gap-1.5 text-xs leading-5 text-muted-foreground">
              <Palette className="size-3.5 shrink-0" />
              <span className="truncate" title={artStyleLabel}>{artStyleLabel}</span>
            </p>
          </div>

          <div
            className={cn(
              "mt-auto flex flex-wrap items-center gap-x-4 gap-y-2 border-t pt-3 text-xs text-muted-foreground",
              view === "list" &&
                "lg:mt-0 lg:flex-col lg:items-start lg:border-t-0 lg:pt-0",
            )}
          >
            <Metadata icon={Layers3}>
              {project.episodeCount} {copy.episodeCount}
            </Metadata>
            <Metadata icon={Clock3}>{formatStudioDate(locale, updatedAt)}</Metadata>
            {shots ? <Metadata icon={Film}>{en ? shots + " shots" : shots + " 镜"}</Metadata> : null}
            {project.failedTaskCount > 0 ? (
              <Metadata className="text-destructive" icon={AlertTriangle}>
                {project.failedTaskCount} {copy.failedTasks}
              </Metadata>
            ) : null}
            {resume && <span className="inline-flex items-center gap-1 font-medium text-primary">
              {resume}<ArrowUpRight className="size-3" />
            </span>}
          </div>
        </Link>

        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                aria-label={copy.projectActions}
                className="absolute top-3 right-3 z-10 text-muted-foreground hover:text-primary aria-expanded:bg-accent aria-expanded:text-primary"
                size="icon-sm"
                type="button"
                variant="ghost"
              />
            }
          >
            <MoreHorizontal className="size-4" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-40">
            <DropdownMenuItem render={<Link href={href} />}>
              <ArrowUpRight />
              {copy.openProject}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onClick={() => setDeleteOpen(true)}
              variant="destructive"
            >
              <Trash2 />
              {copy.deleteProject}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </article>

      <AlertDialog onOpenChange={setDeleteOpen} open={deleteOpen}>
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogMedia className="bg-destructive/10 text-destructive">
              <Trash2 />
            </AlertDialogMedia>
            <AlertDialogTitle>{copy.deleteProjectTitle}</AlertDialogTitle>
            <AlertDialogDescription>
              {copy.deleteProjectDescription.replace("{name}", project.name)}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isDeleting}>
              {copy.cancel}
            </AlertDialogCancel>
            <AlertDialogAction
              disabled={isDeleting}
              onClick={(event) => {
                event.preventDefault();
                void handleDelete();
              }}
              variant="destructive"
            >
              {isDeleting ? (
                <LoaderCircle className="animate-spin" />
              ) : (
                <Trash2 />
              )}
              {isDeleting ? copy.deletingProject : copy.deleteProject}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function Metadata({
  children,
  className,
  icon: Icon,
}: React.PropsWithChildren<{
  className?: string;
  icon: typeof Clock3;
}>) {
  return (
    <span className={cn("inline-flex min-w-0 items-center gap-1.5", className)}>
      <Icon className="size-3.5 shrink-0" />
      <span className="truncate">{children}</span>
    </span>
  );
}

function runStatus(status?: string): StudioStageStatus {
  if (!status) return "not_started";
  if (status === "succeeded") return "completed";
  if (status === "paused") return "paused";
  if (status === "failed" || status === "blocked") return "failed";
  if (["queued", "running", "canceling"].includes(status)) return "running";
  return "not_started";
}
