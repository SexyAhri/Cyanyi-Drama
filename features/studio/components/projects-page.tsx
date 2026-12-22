"use client";

import { useState } from "react";
import { FolderOpen, Grid2X2, List, RotateCcw, Search, X } from "lucide-react";
import dynamic from "next/dynamic";

import { getShellCopy } from "@/components/agent/shell/chat-shell-i18n";
import { Button } from "@/components/ui/button";
import type { ProjectCreationIntent } from "@/lib/projects/creation-intent";
import type { AuthUser } from "@/lib/server/auth";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

import { useProjects } from "../hooks/use-projects";
import { StudioLocaleContext, useStudioLocale } from "../hooks/use-studio-locale";
import { getStudioCopy } from "../i18n";
import { CreateProjectDialog } from "./create-project-dialog";
import { ProjectItem } from "./project-item";
import { StudioAppHeader } from "./studio-app-header";

const AgentSettingsDialog = dynamic(
  () => import("@/components/agent/shell/agent-settings-dialog").then(module => module.AgentSettingsDialog),
  { ssr: false },
);

export function ProjectsPage({
  user,
  creationIntent,
}: {
  user: AuthUser;
  creationIntent: ProjectCreationIntent | null;
}) {
  const { locale, toggleLocale } = useStudioLocale();
  const copy = getStudioCopy(locale);
  const [search, setSearch] = useState("");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [view, setView] = useState<"grid" | "list">("grid");
  const { createProject, data, deleteProject, error, isLoading, reload } =
    useProjects(search);
  const projects = data?.projects ?? [];

  return (
    <StudioLocaleContext.Provider value={locale}>
    <TooltipProvider>
      <div className="flex h-dvh min-h-0 flex-col">
        <StudioAppHeader
          locale={locale}
          onLocaleChange={toggleLocale}
          onOpenSettings={() => setSettingsOpen(true)}
          user={user}
        />
        {settingsOpen && (
          <AgentSettingsDialog
            copy={getShellCopy(locale)}
            open={settingsOpen}
            onOpenChange={setSettingsOpen}
            user={{ id: user.id, name: user.displayName, email: user.email, role: user.role }}
          />
        )}

        <main className="studio-enter min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-7xl px-4 pb-6 sm:px-6">
            <h1 className="sr-only">{copy.projects}</h1>
            <div className="flex items-center gap-2 pt-4">
              <div className="relative min-w-0 max-w-md flex-1 text-muted-foreground focus-within:text-primary">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2" />
                <Input
                  aria-label={copy.searchProjects}
                  className={cn("bg-card pl-8 text-card-foreground caret-primary dark:bg-card", search ? "pr-8" : "pr-2")}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder={copy.searchProjects}
                  value={search}
                />
                {search ? (
                  <Button
                    aria-label={copy.clearSearch}
                    className="absolute top-1/2 right-0.5 -translate-y-1/2"
                    onClick={() => setSearch("")}
                    size="icon-sm"
                    type="button"
                    variant="ghost"
                  >
                    <X className="size-3.5" />
                  </Button>
                ) : null}
              </div>

              {data && (
                <span className="hidden px-2 text-xs text-muted-foreground sm:block">
                  {data.pagination.total} {copy.projectUnit}
                </span>
              )}
              <div className="ml-auto flex h-8 items-center rounded-lg border bg-card p-0.5 text-muted-foreground">
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        aria-label={copy.gridView}
                        aria-pressed={view === "grid"}
                        className="rounded-md aria-pressed:border-primary/25 aria-pressed:bg-accent aria-pressed:text-primary"
                        onClick={() => setView("grid")}
                        size="icon-sm"
                        type="button"
                        variant="ghost"
                      />
                    }
                  >
                    <Grid2X2 className="size-3.5" />
                  </TooltipTrigger>
                  <TooltipContent>{copy.gridView}</TooltipContent>
                </Tooltip>
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        aria-label={copy.listView}
                        aria-pressed={view === "list"}
                        className="rounded-md aria-pressed:border-primary/25 aria-pressed:bg-accent aria-pressed:text-primary"
                        onClick={() => setView("list")}
                        size="icon-sm"
                        type="button"
                        variant="ghost"
                      />
                    }
                  >
                    <List className="size-3.5" />
                  </TooltipTrigger>
                  <TooltipContent>{copy.listView}</TooltipContent>
                </Tooltip>
              </div>
              <CreateProjectDialog
                key={creationIntent ? creationIntent.artStyle ?? "new" : "closed"}
                createProject={createProject}
                initialIntent={creationIntent}
                locale={locale}
              />
            </div>

            {isLoading && !data ? (
              <ProjectSkeletons view={view} />
            ) : error ? (
              <Empty className="mt-4 min-h-80 border bg-card/60">
                <EmptyHeader>
                  <EmptyMedia variant="icon" className="bg-destructive/10 text-destructive">
                    <RotateCcw />
                  </EmptyMedia>
                  <EmptyTitle>{copy.loadFailed}</EmptyTitle>
                  <EmptyDescription>{error}</EmptyDescription>
                </EmptyHeader>
                <EmptyContent>
                  <Button onClick={reload} variant="outline">
                    <RotateCcw className="size-4" />
                    {copy.retry}
                  </Button>
                </EmptyContent>
              </Empty>
            ) : projects.length ? (
              <div
                className={cn(
                  "mt-4",
                  view === "grid"
                    ? "grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3"
                    : "grid gap-3",
                )}
              >
                {projects.map((project) => (
                  <ProjectItem
                    key={project.id}
                    userId={user.id}
                    locale={locale}
                    onDelete={deleteProject}
                    project={project}
                    view={view}
                  />
                ))}
              </div>
            ) : (
              <Empty className="mt-4 min-h-80 border bg-card/60">
                <EmptyHeader>
                  <EmptyMedia variant="icon" className="bg-accent text-primary">
                    <FolderOpen />
                  </EmptyMedia>
                  <EmptyTitle>
                    {search ? copy.noSearchResults : copy.noProjects}
                  </EmptyTitle>
                </EmptyHeader>
                {search && (
                  <EmptyContent>
                    <Button onClick={() => setSearch("")} variant="outline">
                      <X className="size-4" />
                      {copy.clearSearch}
                    </Button>
                  </EmptyContent>
                )}
              </Empty>
            )}
          </div>
        </main>
      </div>
    </TooltipProvider>
    </StudioLocaleContext.Provider>
  );
}

function ProjectSkeletons({ view }: { view: "grid" | "list" }) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        "mt-4",
        view === "grid"
          ? "grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3"
          : "grid gap-3",
      )}
    >
      {Array.from({ length: view === "grid" ? 6 : 4 }).map((_, index) => (
        <div
          className={cn(
            "rounded-lg border bg-card p-4",
            view === "list" && "h-28",
          )}
          key={index}
        >
          <div className="flex items-center gap-3">
            <Skeleton className="size-10 rounded-md" />
            <div className="flex-1 space-y-2">
              <Skeleton className="h-4 w-2/3" />
              <Skeleton className="h-3 w-1/3" />
            </div>
          </div>
          <div className="mt-5 flex gap-5">
            <Skeleton className="h-3 w-16" />
            <Skeleton className="h-3 w-24" />
          </div>
        </div>
      ))}
    </div>
  );
}
