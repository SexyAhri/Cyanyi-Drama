"use client";

import { useEffect, useState } from "react";
import {
  ArrowLeft,
  ChevronDown,
  Clapperboard,
  ListChecks,
  Languages,
  ListTree,
  LoaderCircle,
  MoreHorizontal,
  RefreshCw,
  Settings,
} from "lucide-react";
import Link from "next/link";
import { useSettingsNavigation } from "@/features/studio/hooks/use-workspace-navigation";

import {
  AgentSettingsDialog,
  getShellCopy,
} from "@/components/agent/shell";
import { AuthAccountMenu } from "@/components/auth/account-menu";
import { ProductNavigation } from "@/components/navigation/product-navigation";
import { ThemeChoices, ThemeToggle } from "@/components/theme-toggle";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { ProjectConfig } from "@/lib/projects/types";
import type { AuthUser } from "@/lib/server/auth";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";

import { getStudioCopy } from "../i18n";
import type { StudioLocale } from "../types";
import type { InspectorTab } from "../inspector/studio-inspector";

export function WorkspaceTopbar({
  episodeName,
  episodeId,
  panelId,
  isRefreshing,
  locale,
  onLocaleChange,
  activityTab,
  onOpenActivity,
  onOpenEpisodes,
  onProjectConfigChange,
  onRefresh,
  projectConfig,
  projectId,
  projectName,
  user,
}: {
  episodeName?: string;
  episodeId?: string;
  panelId?: string;
  isRefreshing: boolean;
  locale: StudioLocale;
  onLocaleChange: () => void;
  activityTab: InspectorTab | null;
  onOpenActivity: (tab: InspectorTab) => void;
  onOpenEpisodes: () => void;
  onProjectConfigChange: () => Promise<unknown> | void;
  onRefresh: () => void;
  projectConfig: ProjectConfig;
  projectId: string;
  projectName: string;
  user: AuthUser;
}) {
  const copy = getStudioCopy(locale);
  const shellCopy = getShellCopy(locale);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const { searchParams, replace } = useSettingsNavigation();
  const requestedSettingsTab = parseSettingsTab(searchParams.get("settings"));
  useEffect(() => {
    setSettingsOpen(Boolean(requestedSettingsTab));
  }, [requestedSettingsTab]);

  function updateSettingsQuery(open: boolean, tab = "preferences") {
    setSettingsOpen(open);
    const params = new URLSearchParams(searchParams.toString());
    if (open) params.set("settings", tab);
    else params.delete("settings");
    replace(params);
  }

  function changeSettingsOpen(open: boolean) {
    updateSettingsQuery(open, requestedSettingsTab ?? "preferences");
  }

  function changeSettingsTab(tab: "preferences" | "runtime" | "account" | "usage" | "agents" | "sound") {
    const params = new URLSearchParams(searchParams.toString());
    params.set("settings", tab);
    replace(params);
  }

  return (
    <>
      <header className="flex h-12 shrink-0 items-center gap-1 border-b bg-card px-2 sm:px-3">
        <Tooltip>
          <TooltipTrigger
            render={
              <Link
                aria-label={copy.backToProjects}
                className={buttonVariants({ size: "icon", variant: "ghost" })}
                href="/projects"
              />
            }
          >
            <ArrowLeft className="size-4" />
          </TooltipTrigger>
          <TooltipContent>{copy.backToProjects}</TooltipContent>
        </Tooltip>

        {episodeName && (
          <>
            <span className="hidden max-w-[24vw] truncate text-sm font-semibold sm:block">{projectName}</span>
            <span className="hidden text-border sm:block">/</span>
          </>
        )}
        <Button
          aria-label={copy.openEpisodes}
          title={copy.openEpisodes}
          className="min-w-0 max-w-[46vw] shrink gap-1 px-1 sm:max-w-[24vw] sm:gap-2 sm:px-2"
          onClick={onOpenEpisodes}
          size="sm"
          variant="ghost"
        >
          <ListTree className="size-4 shrink-0" />
          <span className="truncate">{episodeName || projectName}</span>
          <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
        </Button>
        <div className="flex-1" />

        <div className="flex shrink-0 items-center gap-0.5">
          <div className="hidden md:block">
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    aria-label={copy.settings}
                    onClick={() => changeSettingsOpen(true)}
                    size="icon"
                    type="button"
                    variant="ghost"
                  />
                }
              >
                <Settings className="size-4" />
              </TooltipTrigger>
              <TooltipContent>{copy.settings}</TooltipContent>
            </Tooltip>
          </div>
          <div className="hidden md:block">
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    aria-label={copy.refresh}
                    disabled={isRefreshing}
                    onClick={onRefresh}
                    size="icon"
                    type="button"
                    variant="ghost"
                  />
                }
              >
                {isRefreshing ? (
                  <LoaderCircle className="size-4 animate-spin" />
                ) : (
                  <RefreshCw className="size-4" />
                )}
              </TooltipTrigger>
              <TooltipContent>{copy.refresh}</TooltipContent>
            </Tooltip>
          </div>
          <Button
            aria-expanded={activityTab === "agent"}
            aria-controls="studio-activity"
            aria-label={locale === "en" ? "Director" : "导演助手"}
            title={locale === "en" ? "Director" : "导演助手"}
            onClick={() => onOpenActivity("agent")}
            size="sm"
            variant={activityTab === "agent" ? "secondary" : "ghost"}
          >
            <Clapperboard className="size-4 text-primary" />
            <span className="hidden lg:inline">{locale === "en" ? "Director" : "导演助手"}</span>
          </Button>
          <Button
            aria-expanded={activityTab === "operations"}
            aria-controls="studio-activity"
            aria-label={locale === "en" ? "Tasks" : "任务"}
            title={locale === "en" ? "Tasks" : "任务"}
            className="max-sm:w-8 max-sm:px-0"
            onClick={() => onOpenActivity("operations")}
            size="sm"
            variant={activityTab === "operations" ? "secondary" : "ghost"}
          >
            <ListChecks className="size-4" />
            <span className="hidden xl:inline">{locale === "en" ? "Tasks" : "任务"}</span>
          </Button>
          <div
            aria-hidden="true"
            className="mx-1 hidden h-5 w-px bg-border sm:block"
          />
          <ProductNavigation
            compact
            isAdmin={user.role === "ADMIN"}
            locale={locale}
          />
          <div className="hidden md:block">
            <ThemeToggle label={copy.theme} locale={locale} />
          </div>
          <div className="hidden md:block">
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    aria-label={copy.language}
                    onClick={onLocaleChange}
                    size="icon"
                    type="button"
                    variant="ghost"
                  />
                }
              >
                <Languages className="size-4" />
              </TooltipTrigger>
              <TooltipContent>{copy.language}</TooltipContent>
            </Tooltip>
          </div>
          <MobileWorkspaceActions
            isRefreshing={isRefreshing}
            locale={locale}
            onLocaleChange={onLocaleChange}
            onOpenSettings={() => changeSettingsOpen(true)}
            onRefresh={onRefresh}
          />
          <AuthAccountMenu compact locale={locale} user={user} />
        </div>
      </header>

      <AgentSettingsDialog
        copy={shellCopy}
        user={{ id: user.id, name: user.displayName, email: user.email, role: user.role }}
        project={{ id: projectId, name: projectName, config: projectConfig, refresh: onProjectConfigChange }}
        onOpenChange={changeSettingsOpen}
        open={settingsOpen}
        productionScope={{ projectId, episodeId, panelId }}
        initialTab={requestedSettingsTab ?? "preferences"}
        onActiveTabChange={changeSettingsTab}
      />
    </>
  );
}

function parseSettingsTab(value: string | null): "preferences" | "runtime" | "account" | "usage" | "agents" | "sound" | null {
  if (value === "production") return "agents";
  return value === "preferences" || value === "runtime" || value === "account" || value === "usage" || value === "agents" || value === "sound"
    ? value
    : null;
}

function MobileWorkspaceActions({
  isRefreshing,
  locale,
  onLocaleChange,
  onOpenSettings,
  onRefresh,
}: {
  isRefreshing: boolean;
  locale: StudioLocale;
  onLocaleChange: () => void;
  onOpenSettings: () => void;
  onRefresh: () => void;
}) {
  const copy = getStudioCopy(locale);
  const moreActions = locale === "zh-CN" ? "更多操作" : "More actions";

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            aria-label={moreActions}
            className="md:hidden"
            size="icon-sm"
            title={moreActions}
            type="button"
            variant="ghost"
          />
        }
      >
        <MoreHorizontal />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48">
        <DropdownMenuItem onClick={onOpenSettings}>
          <Settings />
          {copy.settings}
        </DropdownMenuItem>
        <DropdownMenuItem disabled={isRefreshing} onClick={onRefresh}>
          {isRefreshing ? (
            <LoaderCircle className="animate-spin" />
          ) : (
            <RefreshCw />
          )}
          {copy.refresh}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={onLocaleChange}>
          <Languages />
          {copy.language}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <ThemeChoices label={copy.theme} locale={locale} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
