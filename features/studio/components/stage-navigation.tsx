import {
  AudioLines,
  BookOpenText,
  Clapperboard,
  Download,
  Network,
  UsersRound,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { getStudioCopy } from "../i18n";
import type { StudioLocale, StudioStageId, StudioStageState } from "../types";

const NAVIGATION_KEYS = new Set(["ArrowLeft", "ArrowRight", "Home", "End"]);

const steps = [
  { id: "writing", icon: BookOpenText, zh: "剧本", en: "Script" },
  { id: "assets", icon: UsersRound, zh: "资产", en: "Assets" },
  { id: "shots", icon: Clapperboard, zh: "分镜与视频", en: "Shots" },
  { id: "delivery", icon: Download, zh: "导出", en: "Export" },
] as const;

export function studioNavigationStep(stage: StudioStageId) {
  return stage === "storyboard" ? "shots" : stage;
}

export function StageNavigation({
  activeStage,
  locale,
  onSelect,
  stages,
  canvasOpen,
  onCanvas,
  hasEpisode,
}: {
  activeStage: StudioStageId;
  locale: StudioLocale;
  onSelect: (stageId: StudioStageId) => void;
  stages: StudioStageState[];
  canvasOpen: boolean;
  onCanvas: () => void;
  hasEpisode: boolean;
}) {
  const en = locale === "en";
  const current = studioNavigationStep(activeStage);
  return (
    <div className="flex h-11 shrink-0 items-center gap-1 border-b bg-background px-1 sm:px-4">
      <nav
        aria-label={getStudioCopy(locale).productionStages}
        className="flex h-full min-w-0 flex-1 items-stretch"
      >
        {steps.map(({ id, icon: Icon, zh, en: english }, index) => {
          const active = !canvasOpen && current === id;
          const status = stages.find((stage) => stage.id === id);
          return (
            <button
              key={id}
              disabled={!hasEpisode && (id === "shots" || id === "delivery")}
              aria-current={active ? "step" : undefined}
              type="button"
              title={
                status
                  ? (stageProgressLabel(status, locale) ?? undefined)
                  : undefined
              }
              className={cn(
                "relative flex grow items-center justify-center gap-2 whitespace-nowrap border-b-2 px-1 text-xs font-medium transition-colors hover:text-foreground focus-visible:outline-ring disabled:opacity-50 sm:grow-0 sm:px-6 sm:text-sm",
                active
                  ? "border-primary text-primary"
                  : "border-transparent text-muted-foreground",
              )}
              onClick={() => onSelect(id)}
              onKeyDown={(event) => {
                if (!NAVIGATION_KEYS.has(event.key)) return;
                event.preventDefault();
                const next = getStageNavigationTarget(
                  index,
                  event.key,
                  hasEpisode ? steps.length : 2,
                );
                event.currentTarget.parentElement
                  ?.querySelectorAll("button")
                  [next]?.focus();
                onSelect(steps[next].id);
              }}
            >
              <Icon className="hidden size-4 sm:block" />
              {en ? english : zh}
            </button>
          );
        })}
      </nav>
      <div className="flex shrink-0 items-center gap-0.5 border-l pl-1 sm:gap-2 sm:pl-3">
        {[
          {
            label: en ? "Sound" : "声音",
            icon: AudioLines,
            action: () => onSelect("audio"),
            active: !canvasOpen && activeStage === "audio",
          },
          {
            label: en ? "Canvas" : "画布",
            icon: Network,
            action: onCanvas,
            active: canvasOpen,
          },
        ].map(({ label, icon: Icon, action, active }) => (
          <Button
            key={label}
            className="aria-pressed:bg-accent aria-pressed:text-primary max-sm:px-2"
            variant={active ? "secondary" : "ghost"}
            size="sm"
            aria-pressed={active}
            aria-label={label}
            title={label}
            disabled={!hasEpisode}
            onClick={action}
          >
            <Icon className="size-4" />
            <span className="hidden sm:inline">{label}</span>
          </Button>
        ))}
      </div>
    </div>
  );
}

export function stageProgressLabel(
  stage: StudioStageState,
  locale: "en" | "zh-CN",
) {
  if (stage.totalTasks <= 0) return null;
  return locale === "en"
    ? `${stage.completedTasks} of ${stage.totalTasks} complete${stage.failedTasks ? `, ${stage.failedTasks} failed or blocked` : ""}`
    : `已完成 ${stage.completedTasks}/${stage.totalTasks} 项${stage.failedTasks ? `，失败或阻塞 ${stage.failedTasks} 项` : ""}`;
}

export function getStageNavigationTarget(
  currentIndex: number,
  key: string,
  itemCount: number,
) {
  if (itemCount <= 0) return 0;
  if (key === "Home") return 0;
  if (key === "End") return itemCount - 1;
  if (key === "ArrowLeft") return (currentIndex - 1 + itemCount) % itemCount;
  if (key === "ArrowRight") return (currentIndex + 1) % itemCount;
  return currentIndex;
}
