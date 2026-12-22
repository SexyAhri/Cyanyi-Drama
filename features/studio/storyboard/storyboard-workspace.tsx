"use client";

import {
  Ban,
  CircleCheck,
  Clapperboard,
  LoaderCircle,
  Pause,
  Play,
  RotateCcw,
  Scissors,
  Merge,
  TriangleAlert,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import { peekStudioCache } from "../request-cache";
import { useStudioCacheRevision } from "../hooks/use-studio-cache-revision";

import {
  controlStudioWorkflow,
  loadStudioStoryboard,
  saveStudioStoryboard,
  startStudioStoryboardWorkflow,
} from "../api";
import { StatusIndicator } from "../components/status-indicator";
import { ModelSelect } from "../components/model-select";
import { useStudioConfirmation } from "../components/use-studio-confirmation";
import { getStudioCopy } from "../i18n";
import {
  getWorkflowForStage,
  getWorkflowContentRevision,
  runtimeStatusToStageStatus,
} from "../stage-state";
import type {
  StudioLocale,
  StudioSelectionContext,
  StudioStoryboardData,
  StudioStoryboardPanel,
  WorkspaceSnapshot,
  StudioModelOption,
} from "../types";
import { shotDialogue } from "../shots/shot-view-model";
import { AddShotDialog } from "./add-shot-dialog";
import { PanelEditorDialog } from "./panel-editor-dialog";
import { PromptText } from "../writing/script-editor";
import { DirectorReviewPanel } from "./director-review-panel";
import { StoryboardProgressPanel } from "./storyboard-progress-panel";
import { StoryboardHistory } from "./storyboard-history";
import { ReplanPrice } from "./replan-price";
import {
  getPanelContinuityIssues,
  mergeStoryboardPanelWithNext,
  replaceStoryboardPanel,
  splitStoryboardPanel,
  storyboardMergeIssue,
  storyboardPacing,
  storyboardSplitIssue,
} from "./storyboard-view-model";
import {
  getPrevisReadiness,
  parseActingDirections,
  parsePhotographyRules,
  type PrevisSpecKey,
} from "./previs-view-model";

export function StoryboardWorkspace({
  focusedPanelId,
  onPanelChange,
  onProduce,
  onConfigure,
  analysisModelId,
  models,
  onAnalysisModelChange,
  episode,
  locale,
  onContextChange,
  onRefresh,
  snapshot,
}: {
  focusedPanelId?: string;
  onPanelChange: (id: string) => void;
  onProduce: (id: string) => void;
  onConfigure: () => void;
  analysisModelId: string;
  models: StudioModelOption[];
  onAnalysisModelChange: (id: string) => void;
  episode: WorkspaceSnapshot["project"]["episodes"][number];
  locale: StudioLocale;
  onContextChange: (selection?: StudioSelectionContext) => void;
  onRefresh: () => Promise<unknown> | void;
  snapshot: WorkspaceSnapshot;
}) {
  const copy = getStudioCopy(locale);
  const { confirm, confirmationDialog } = useStudioConfirmation(locale);
  const cacheRevision = useStudioCacheRevision();
  const cacheUrl = `/api/projects/${encodeURIComponent(snapshot.project.id)}/episodes/${encodeURIComponent(episode.id)}/storyboard`;
  const [data, setData] = useState<StudioStoryboardData | null>(
    () => peekStudioCache<StudioStoryboardData>(cacheUrl) ?? null,
  );
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(() => !peekStudioCache(cacheUrl));
  const [isActing, setIsActing] = useState(false);

  const [reviewStoryboard, setReviewStoryboard] = useState(false);
  const [showSaved, setShowSaved] = useState(false);
  const [replanConfirmOpen, setReplanConfirmOpen] = useState(false);
  const analysisModel = models.find(item => item.id === analysisModelId);

  const projectId = snapshot.project.id;
  const workflows = snapshot.workflows.filter(
    (workflow) => workflow.episodeId === episode.id,
  );
  const workflow = getWorkflowForStage(workflows, "storyboard");
  const workflowRevision = getWorkflowContentRevision(workflow);

  const load = useCallback(
    async (signal?: AbortSignal) => {
      setError(null);
      try {
        const result = await loadStudioStoryboard(
          projectId,
          episode.id,
          signal,
        );
        if (!signal?.aborted) setData(result);
        return result;
      } catch (requestError) {
        if (!signal?.aborted) {
          setError(
            requestError instanceof Error
              ? requestError.message
              : copy.loadFailed,
          );
        }
        return null;
      } finally {
        if (!signal?.aborted) setIsLoading(false);
      }
    },
    [copy.loadFailed, episode.id, projectId],
  );

  useEffect(() => {
    const controller = new AbortController();
    const cached = peekStudioCache<StudioStoryboardData>(cacheUrl);
    if (cached) setData(cached);
    setIsLoading(!cached);
    void load(controller.signal);
    return () => controller.abort();
  }, [load, workflowRevision, cacheUrl, cacheRevision]);
  const progressActive = ["queued", "running", "canceling"].includes(
    data?.progress?.status ?? workflow?.status ?? "",
  );
  useEffect(() => {
    if (!progressActive) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      if (controller.signal.aborted) return;
      await load(controller.signal);
      if (!controller.signal.aborted) timer = setTimeout(poll, 5000);
    };
    timer = setTimeout(poll, 5000);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [load, progressActive]);
  useEffect(() => {
    setShowSaved(false);
  }, [episode.id, workflow?.id]);

  const panels = useMemo(
    () => data?.storyboard?.panels ?? [],
    [data?.storyboard?.panels],
  );
  const selectedPanel =
    panels.find((panel) => panel.id === focusedPanelId) ?? panels[0];
  const targetSeconds = snapshot.project.config.episodeTargetDurationSeconds;
  const { counts, durationSeconds, missingDurations, gap, warnings } = useMemo(
    () => storyboardPacing(panels, targetSeconds, locale),
    [panels, targetSeconds, locale],
  );
  const shotList = useRef<HTMLDivElement>(null);
  function showNextWarning() {
    const ids = [...warnings.keys()];
    const nextId = ids[(ids.indexOf(selectedPanel.id) + 1) % ids.length];
    const index = panels.findIndex(panel => panel.id === nextId);
    if (index < 0) return;
    onPanelChange(nextId);
    const button = shotList.current?.querySelectorAll("button")[index];
    button?.focus({ preventScroll: true });
    button?.scrollIntoView({ block: "nearest" });
  }
  const hasProgress =
    !!data?.progress &&
    (progressActive ||
      (data.progress.completedPanels > 0 && data.progress.status !== "succeeded") ||
      data.progress.status === "paused");
  const showProgress = hasProgress && (!showSaved || !panels.length);

  useEffect(() => {
    onContextChange(
      selectedPanel && !showProgress
        ? {
            id: selectedPanel.id,
            kind: "panel",
            label: `${copy.panel} ${String(selectedPanel.panelIndex + 1).padStart(2, "0")}`,
            metadata: {
              clipId: selectedPanel.clipId,
              duration: selectedPanel.durationSeconds ?? 0,
              shotType: selectedPanel.shotType ?? "",
            },
          }
        : undefined,
    );
  }, [copy.panel, onContextChange, selectedPanel, showProgress]);

  async function refreshAll() {
    await Promise.all([load(), onRefresh()]);
  }

  function startWorkflow() {
    if (panels.length) {
      setReplanConfirmOpen(true);
      return;
    }
    void runWorkflow();
  }

  async function runWorkflow() {
    const model = analysisModel;
    if (!model) {
      toast.error(
        locale === "zh-CN"
          ? "请先选择导演分析模型"
          : "Select a director model first",
      );
      return;
    }
    setIsActing(true);
    try {
      const result = await startStudioStoryboardWorkflow(
        projectId,
        episode.id,
        {
          locale: locale === "en" ? "en" : "zh",
          channelId: model.channelId,
          model: model.modelId,
          options: { reviewStoryboard },
        },
      );
      toast.success(result.reused ? copy.workflowReused : copy.workflowStarted);
      await refreshAll();
    } catch (requestError) {
      toast.error(
        requestError instanceof Error
          ? requestError.message
          : copy.actionFailed,
      );
    } finally {
      setIsActing(false);
    }
  }

  async function controlWorkflow(
    action: "cancel" | "continue" | "pause" | "resume",
  ) {
    if (!workflow) return;
    setIsActing(true);
    try {
      await controlStudioWorkflow(workflow.id, action);
      await refreshAll();
    } catch (requestError) {
      toast.error(
        requestError instanceof Error
          ? requestError.message
          : copy.actionFailed,
      );
    } finally {
      setIsActing(false);
    }
  }

  async function addShot(prompt: string, durationSeconds: number) {
    const existing = data?.storyboard;
    const panelIndex = panels.reduce(
      (next, panel) => Math.max(next, panel.panelIndex + 1),
      0,
    );
    const result = await saveStudioStoryboard(projectId, episode.id, {
      expectedVersion: existing?.version ?? null,
      status: existing?.status ?? "review_required",
      sourceHash: existing?.sourceHash ?? null,
      panels: [
        ...panels,
        {
          panelIndex,
          description: prompt,
          videoPrompt: prompt,
          durationSeconds,
        },
      ],
    });
    const next = result.storyboard?.panels.find(
      (panel) => panel.panelIndex === panelIndex,
    );
    if (!next) throw new Error(copy.actionFailed);
    setData((current) =>
      current ? { ...current, storyboard: result.storyboard } : result,
    );
    onPanelChange(next.id);
    toast.success(copy.panelSaved);
    void onRefresh();
  }

  async function savePanel(nextPanel: StudioStoryboardPanel) {
    if (!data?.storyboard) return;
    const current = data.storyboard.panels.find(
      (panel) => panel.id === nextPanel.id,
    );
    if (!current || current.updatedAt !== nextPanel.updatedAt) {
      throw new Error(
        locale === "en"
          ? "This shot changed. Reopen it before saving."
          : "镜头已有更新，请重新打开后再编辑。",
      );
    }
    return savePanels(
      replaceStoryboardPanel(data.storyboard.panels, nextPanel),
      data.storyboard.status,
    );
  }

  async function savePanels(
    nextPanels: StudioStoryboardPanel[],
    status: string,
  ) {
    if (!data?.storyboard) throw new Error(copy.loadFailed);
    setIsActing(true);
    try {
      const result = await saveStudioStoryboard(projectId, episode.id, {
        status,
        sourceHash: data.storyboard.sourceHash,
        expectedVersion: data.storyboard.version,
        panels: nextPanels,
      });
      setData((current) =>
        current ? { ...current, storyboard: result.storyboard } : current,
      );
      toast.success(copy.panelSaved);
      await onRefresh();
    } finally {
      setIsActing(false);
    }
  }

  async function changeShots(action: "merge" | "split" | "approve") {
    if (!data?.storyboard || !selectedPanel || isActing) return;
    const panelId = selectedPanel.id;
    const index = panels.indexOf(selectedPanel);
    const changed =
      action === "merge" ? panels.slice(index, index + 2) : [selectedPanel];
    if (
      action !== "approve" &&
      changed.some(
        (panel) =>
          panel.videoAssetId ||
          panel.lipSyncAssetId ||
          panel.imageAssetId ||
          panel.videoSegments.some((segment) => segment.videoAssetId),
      )
    ) {
      if (
        !(await confirm({
          title:
            locale === "en"
              ? "Change the selected shots?"
              : "调整已选用素材的镜头？",
          description:
            locale === "en"
              ? "This changes the timing. You may need to select or generate the media again."
              : "调整会改变镜头时长，可能需要重新选用或生成这些镜头的素材。",
        }))
      )
        return;
    }
    const next =
      action === "split"
        ? splitStoryboardPanel(panels, panelId)
        : action === "merge"
          ? mergeStoryboardPanelWithNext(panels, panelId)
          : panels;
    if (!next) return;
    try {
      await savePanels(
        next,
        action === "approve" ? "ready" : "review_required",
      );
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : copy.actionFailed);
    }
  }

  if (isLoading && !data) {
    return (
      <div className="flex h-full min-h-96 items-center justify-center text-muted-foreground">
        <LoaderCircle className="size-5 animate-spin" />
      </div>
    );
  }

  return (
    <div className="w-full px-3 py-3 sm:px-5 xl:flex xl:h-full xl:min-h-0 xl:flex-col xl:overflow-hidden">
      <header className="flex shrink-0 flex-wrap items-center gap-2 border-b pb-3">
        {panels.length > 0 && !showProgress && (
          <div className="mr-auto flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            <span className="font-medium text-foreground">{counts}</span>
            <span
              className={cn(
                (durationSeconds > targetSeconds || gap) &&
                  "text-[color:color-mix(in_srgb,var(--status-warning)_75%,var(--foreground))]",
              )}
            >
              {locale === "en"
                ? `${durationSeconds}s / ${targetSeconds}s target`
                : `${durationSeconds} 秒 / 目标 ${targetSeconds} 秒`}
            </span>
            {!!missingDurations &&
              (locale === "en"
                ? missingDurations + " missing durations"
                : missingDurations + " 段未设时长")}
            {warnings.size > 0 && (
              <button
                type="button"
                className="flex items-center gap-1 py-1 text-[color:color-mix(in_srgb,var(--status-warning)_75%,var(--foreground))] hover:underline"
                onClick={showNextWarning}
                title={locale === "en" ? "Show next flagged shot" : "定位下一处动作缺失"}
              >
                <TriangleAlert className="size-3.5" />
                {locale === "en"
                  ? warnings.size + (warnings.size === 1 ? " segment needs action" : " segments need action")
                  : warnings.size + " 段缺少动作"}
              </button>
            )}
          </div>
        )}
        {workflow && (progressActive || workflow.status === "paused") && (
          <StatusIndicator
            locale={locale}
            status={runtimeStatusToStageStatus(workflow.status)}
          />
        )}
        {hasProgress && panels.length > 0 && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => setShowSaved((value) => !value)}
            >
              {showSaved
                ? locale === "en"
                  ? "Progress"
                  : "生成进度"
                : locale === "en"
                  ? "Existing shots"
                  : "查看已有镜头"}
            </Button>
          )}
        {models.length > 0 ? (
          <>
            <ModelSelect
              models={models}
              value={analysisModelId}
              onChange={onAnalysisModelChange}
              placeholder={locale === "en" ? "Director model" : "拆镜模型"}
              className="w-44"
              disabled={isActing || progressActive}
            />
            <label className="flex items-center gap-1.5 text-xs">
              <input
                type="checkbox"
                checked={reviewStoryboard}
                disabled={isActing || progressActive}
                onChange={(event) => setReviewStoryboard(event.target.checked)}
              />
              {locale === "en"
                ? "Extra AI review (uses credits)"
                : "追加 AI 审核（消耗额度）"}
            </label>
          </>
        ) : (
          <Button size="sm" variant="outline" onClick={onConfigure}>
            {locale === "en" ? "Configure AI model" : "配置拆镜模型"}
          </Button>
        )}
        {(models.length > 0 ||
          workflow?.status === "blocked" ||
          progressActive ||
          workflow?.status === "paused" ||
          workflow?.status === "failed") && (
          <WorkflowButtons
            disabled={isActing}
            hasWorkflow={panels.length > 0}
            locale={locale}
            onAction={controlWorkflow}
            onStart={startWorkflow}
            status={workflow?.status}
          />
        )}
        <AddShotDialog
          disabled={isActing || progressActive || !!error || !data}
          locale={locale}
          onAdd={addShot}
        />
        {data?.storyboard && (
          <StoryboardHistory
            disabled={isActing || progressActive}
            projectId={projectId}
            episodeId={episode.id}
            version={data.storyboard.version}
            locale={locale}
            onRestored={async () => {
              setShowSaved(true);
              await refreshAll();
            }}
          />
        )}
        {selectedPanel && !showProgress && (
          <Button size="sm" onClick={() => onProduce(selectedPanel.id)}>
            <Clapperboard />
            {locale === "en" ? "Produce shot" : "制作此镜"}
          </Button>
        )}
      </header>
      {!showProgress && (gap || data?.storyboard?.status === "director_review_required") && (
        <div className="flex shrink-0 flex-wrap items-center gap-3 border-b py-2 text-xs">
          {gap ?? (locale === "en"
            ? "Check timing and dialogue, or try the shot now."
            : "建议核对时长和对白，也可直接试拍。")}
          {data?.storyboard?.status === "director_review_required" && (
            <Button
              variant="outline"
              size="sm"
              disabled={isActing || progressActive}
              onClick={() => void changeShots("approve")}
            >
              {locale === "en" ? "Mark reviewed" : "标记已核对"}
            </Button>
          )}
        </div>
      )}
      {!showProgress && (
        <DirectorReviewPanel
          value={selectedPanel?.actingNotes?.directorReview}
          locale={locale}
        />
      )}

      <div className="min-w-0 pt-4 xl:flex xl:min-h-0 xl:flex-1 xl:flex-col xl:overflow-hidden">
        {error ? (
          <div className="flex items-center justify-between gap-3 border-b py-3">
            <p className="text-sm text-destructive">{error}</p>
            <Button onClick={() => void load()} size="sm" variant="outline">
              {copy.retry}
            </Button>
          </div>
        ) : null}

        {showProgress && data?.progress ? (
          <>
            <StoryboardProgressPanel
              key={data.progress.runId}
              progress={data.progress}
              locale={locale}
            />
          </>
        ) : !panels.length ? (
          <div className="flex min-h-96 flex-col items-center justify-center gap-3 border-b text-center text-muted-foreground">
            <Clapperboard className="size-6" />
            <p className="max-w-md text-sm leading-6">
              {locale === "en"
                ? "Add your first shot, or use AI to turn the episode script into shots."
                : "手动添加第一镜，或用 AI 从本集剧本拆镜。"}
            </p>
          </div>
        ) : (
          <div className="grid min-h-152 border-b lg:grid-cols-[15rem_minmax(0,1fr)] xl:min-h-0 xl:flex-1 xl:overflow-hidden">
            <aside className="border-b lg:border-r lg:border-b-0 xl:flex xl:min-h-0 xl:flex-col">
              <div className="flex h-11 items-center justify-between border-b px-3">
                <h2 className="text-xs font-semibold">
                  {locale === "en" ? "Shots" : "镜头"}
                </h2>
                <Badge variant="secondary">{panels.length}</Badge>
              </div>
              <div ref={shotList} className="max-h-40 overflow-y-auto p-1.5 lg:max-h-96 xl:max-h-none xl:flex-1">
                {panels.map((panel) => {
                  return (
                    <button
                      aria-current={
                        panel.id === selectedPanel?.id ? "true" : undefined
                      }
                      className={cn(
                        "grid h-16 w-full grid-cols-[1.5rem_minmax(0,1fr)] items-center gap-2.5 rounded-md px-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                        panel.id === selectedPanel?.id
                          ? "bg-accent text-primary"
                          : "hover:bg-muted/60",
                      )}
                      key={panel.id}
                      onClick={() => {
                        onPanelChange(panel.id);
                      }}
                      type="button"
                    >
                      <span className="flex flex-col gap-1 font-mono text-[11px] text-muted-foreground">
                        {String(panel.panelIndex + 1).padStart(2, "0")}
                        {warnings.has(panel.id) && (
                          <span title={warnings.get(panel.id)}>
                            <TriangleAlert className="size-3.5 text-status-warning" />
                            <span className="sr-only">{warnings.get(panel.id)}</span>
                          </span>
                        )}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium">
                          {panel.description ||
                            panel.videoPrompt ||
                            panel.shotType ||
                            copy.panel}
                        </span>
                        <span
                          className="mt-1 block truncate text-xs text-muted-foreground"
                          title={panelListMetadata(panel, copy.seconds)}
                        >
                          {panelListMetadata(panel, copy.seconds)}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </aside>

            {selectedPanel ? (
              <PanelDetails
                key={selectedPanel.id}
                pacingWarning={warnings.get(selectedPanel.id)}
                mergeIssue={storyboardMergeIssue(
                  panels,
                  selectedPanel.id,
                  locale,
                )}
                splitIssue={storyboardSplitIssue(selectedPanel, locale)}
                busy={isActing}
                issues={getPanelContinuityIssues(
                  selectedPanel,
                  data?.continuityIssues ?? [],
                )}
                locale={locale}
                onMerge={() => changeShots("merge")}
                onSave={savePanel}
                onSplit={() => changeShots("split")}
                panel={selectedPanel}
              />
            ) : null}
          </div>
        )}
      </div>
      {confirmationDialog}
      <AlertDialog onOpenChange={setReplanConfirmOpen} open={replanConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {locale === "en"
                ? `Replace all ${panels.length} shots in this episode?`
                : `替换本集已有的 ${panels.length} 个镜头？`}
            </AlertDialogTitle>
            <AlertDialogDescription>
            {replanConfirmOpen && analysisModel && (
              <ReplanPrice model={analysisModel} locale={locale} review={reviewStoryboard} />
            )}
              <span className="mt-2 block">
                {locale === "en"
                  ? "The current plan will be saved in Shot history before replacement. Review media selections afterward."
                  : "替换前会保留当前版，可在「分镜历史」恢复。新分镜的素材需要重新核对。"}
              </span>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isActing}>
              {locale === "en" ? "Cancel" : "取消"}
            </AlertDialogCancel>
            <AlertDialogAction
              disabled={isActing}
              onClick={(event) => {
                event.preventDefault();
                setReplanConfirmOpen(false);
                void runWorkflow();
              }}
            >
              {locale === "en" ? "Continue and replan" : "确认并重新拆镜"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function panelListMetadata(panel: StudioStoryboardPanel, secondsLabel: string) {
  return [
    panel.shotType,
    panel.locationName,
    panel.cameraMove,
    panel.durationSeconds ? `${panel.durationSeconds} ${secondsLabel}` : null,
  ]
    .filter((value): value is string => Boolean(value))
    .join(" · ");
}

function PanelDetails({
  pacingWarning,
  mergeIssue,
  splitIssue,
  busy,
  issues,
  locale,
  onMerge,
  onSave,
  onSplit,
  panel,
}: {
  pacingWarning?: string;
  mergeIssue: string | null;
  splitIssue: string | null;
  busy: boolean;
  issues: StudioStoryboardData["continuityIssues"];
  locale: StudioLocale;
  onMerge: (panelId: string) => Promise<unknown> | void;
  onSave: (panel: StudioStoryboardPanel) => Promise<unknown> | void;
  onSplit: (panelId: string) => Promise<unknown> | void;
  panel: StudioStoryboardPanel;
}) {
  const copy = getStudioCopy(locale);
  const photography = parsePhotographyRules(panel.photographyRules);
  const acting = new Map(
    parseActingDirections(panel.actingNotes).map((item) => [item.name, item]),
  );
  const undirected = panel.characters.filter((name) => !acting.has(name));
  const readiness = getPrevisReadiness(panel, issues);
  const dialogue = shotDialogue(panel);
  const metadata = [
    [copy.location, panel.locationName],
    [copy.cast, panel.characters.join(" · ")],
    [copy.propAssets, panel.props.join(" · ")],
  ].filter(([, value]) => value);
  const description =
    panel.description || panel.videoPrompt || panel.imagePrompt;
  const tools =
    locale === "zh-CN"
      ? {
          split: "拆分镜头",
          merge: "与下一镜合并",
          scene: "场次",
          speaker: "口型角色",
          lipSync: "口型文本",
          voiceover: "画外音",
          startState: "镜头开始状态",
          endState: "镜头结束状态",
          motionBeats: "关键动作节拍",
          noActingNotes: "未单独指定表演",
          worldContext: "世界观与战力约束",
          realm: "当前境界",
          technique: "功法 / 招式",
          powerRule: "威力与限制",
          environmentScale: "场景尺度",
          vfxCues: "VFX 时间点",
          sfxCues: "SFX / Foley 时间点",
          overview: "画面",
          actionPerformance: "表演",
          cameraDesign: "摄影",
          generationPrompts: "提示词",
          continuity: "连续性",
          dialogue: "对白与声音",
          imagePrompt: "图片提示词",
          videoPrompt: "视频提示词",
          sourceEvidence: "原文依据",
          noContinuityIssues: "当前镜头未发现连续性问题",
        }
      : {
          split: "Split shot",
          merge: "Merge with next",
          scene: "Scene",
          speaker: "Lip-sync speaker",
          lipSync: "Lip-sync text",
          voiceover: "Voice-over",
          startState: "Start state",
          endState: "End state",
          motionBeats: "Key motion beats",
          noActingNotes: "No individual direction",
          worldContext: "World and power constraints",
          realm: "Current realm",
          technique: "Technique / skill",
          powerRule: "Power rule and limit",
          environmentScale: "Environment scale",
          vfxCues: "Timed VFX cues",
          sfxCues: "Timed SFX / Foley cues",
          overview: "Shot overview",
          actionPerformance: "Action & performance",
          cameraDesign: "Camera design",
          generationPrompts: "Generation prompts",
          continuity: "Continuity",
          dialogue: "Dialogue & sound",
          imagePrompt: "Image prompt",
          videoPrompt: "Video prompt",
          sourceEvidence: "Source evidence",
          noContinuityIssues: "No continuity issues found for this shot",
        };

  return (
    <section className="studio-enter min-w-0 py-3 sm:p-5 xl:flex xl:min-h-0 xl:flex-1 xl:flex-col">
      <header className="flex shrink-0 items-center justify-between gap-2 border-b pb-3">
        <div className="flex min-w-0 items-center gap-3">
          <span className="shrink-0 text-sm font-medium">
            {copy.panel} {String(panel.panelIndex + 1).padStart(2, "0")}
          </span>
          <span className="truncate text-xs text-muted-foreground">
            {[
              panel.shotType,
              panel.cameraMove,
              panel.durationSeconds
                ? `${panel.durationSeconds} ${copy.seconds}`
                : null,
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Button
            disabled={busy}
            aria-disabled={!!splitIssue}
            onClick={() =>
              splitIssue ? toast.info(splitIssue) : void onSplit(panel.id)
            }
            size="icon-sm"
            title={splitIssue ?? tools.split}
            type="button"
            variant="outline"
          >
            <Scissors className="size-4" />
            <span className="sr-only">{tools.split}</span>
          </Button>
          <Button
            disabled={busy}
            aria-disabled={!!mergeIssue}
            onClick={() =>
              mergeIssue ? toast.info(mergeIssue) : void onMerge(panel.id)
            }
            size="icon-sm"
            title={mergeIssue ?? tools.merge}
            type="button"
            variant="outline"
          >
            <Merge className="size-4" />
            <span className="sr-only">{tools.merge}</span>
          </Button>
          <PanelEditorDialog locale={locale} onSave={onSave} panel={panel} />
        </div>
      </header>

      {pacingWarning && (
        <p className="flex items-start gap-2 border-b py-2 text-xs leading-5">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-status-warning" />
          {pacingWarning}
        </p>
      )}
      <Tabs
        className="min-h-136 pt-3 xl:min-h-0 xl:flex-1 xl:overflow-hidden"
        defaultValue="overview"
        key={panel.id}
      >
        <TabsList
          className="max-w-full shrink-0 justify-start overflow-x-auto"
          variant="line"
        >
          <TabsTrigger value="overview">{tools.overview}</TabsTrigger>
          <TabsTrigger value="action">{tools.actionPerformance}</TabsTrigger>
          <TabsTrigger value="camera">{tools.cameraDesign}</TabsTrigger>
          <TabsTrigger value="prompts">{tools.generationPrompts}</TabsTrigger>
          <TabsTrigger value="continuity">
            {tools.continuity}
            {issues.length ? (
              <Badge variant="secondary">{issues.length}</Badge>
            ) : null}
          </TabsTrigger>
        </TabsList>

        <TabsContent
          className="mt-0 min-h-0 overflow-y-auto py-5 pr-2"
          value="overview"
        >
          <div className="max-w-4xl space-y-5">
            {metadata.length > 0 && (
              <dl className="flex flex-wrap gap-x-8 gap-y-3 text-sm">
                {metadata.map(([label, value]) => (
                  <PanelSpec key={label} label={label ?? ""} value={value} />
                ))}
              </dl>
            )}
            {description && (
              <p className="whitespace-pre-wrap break-words text-base leading-8">
                {description}
              </p>
            )}
            {(dialogue.length > 0 || panel.subtitleText) && (
              <section className="border-t pt-4">
                <h3 className="mb-3 text-xs font-semibold text-muted-foreground">
                  {tools.dialogue}
                </h3>
                {dialogue.length > 0 ? (
                  <ol className="space-y-2 text-sm leading-6">
                    {dialogue.map(({ speaker, content }, index) => (
                      <li
                        key={index}
                        className="grid grid-cols-[minmax(4rem,18%)_1fr] gap-3"
                      >
                        <span className="font-medium">
                          {speaker || tools.voiceover}
                        </span>
                        <span className="whitespace-pre-wrap break-words">
                          {content}
                        </span>
                      </li>
                    ))}
                  </ol>
                ) : (
                  <p className="whitespace-pre-wrap text-sm leading-6">
                    {panel.subtitleText}
                  </p>
                )}
              </section>
            )}
            {panel.videoPrompt && panel.videoPrompt !== description && (
              <section className="border-t pt-4">
                <h3 className="mb-2 text-xs font-semibold text-muted-foreground">
                  {tools.videoPrompt}
                </h3>
                <p className="whitespace-pre-wrap wrap-anywhere text-sm leading-6">
                  <PromptText value={panel.videoPrompt} />
                </p>
              </section>
            )}
            {!!readiness.missing.length && (
              <details className="border-t py-3 text-xs text-muted-foreground">
                <summary className="cursor-pointer">
                  {locale === "en"
                    ? "Optional shot details"
                    : "可补充的镜头细节"}
                </summary>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {readiness.missing.map((key) => (
                    <Badge key={key} variant="outline">
                      {previsSpecLabel(copy, key)}
                    </Badge>
                  ))}
                </div>
              </details>
            )}
          </div>
        </TabsContent>

        <TabsContent
          className="mt-0 min-h-0 overflow-y-auto py-5 pr-2"
          value="action"
        >
          <div
            className={cn(
              "grid gap-8",
              panel.characters.length > 0 &&
                "xl:grid-cols-[minmax(0,1.2fr)_minmax(22rem,0.8fr)]",
            )}
          >
            <section>
              <h3 className="text-sm font-semibold">{tools.motionBeats}</h3>
              <ol className="mt-3 divide-y border-y">
                {panel.motionBeats.map((beat, index) => (
                  <li
                    className="grid gap-2 py-3 sm:grid-cols-[5rem_minmax(0,1fr)]"
                    key={`${String(beat.startSecond)}-${String(beat.endSecond)}-${index}`}
                  >
                    <span className="font-mono text-xs text-muted-foreground">
                      {String(beat.startSecond ?? "?")}-
                      {String(beat.endSecond ?? "?")}s
                    </span>
                    <span>
                      <span className="block text-sm">
                        {String(beat.action ?? "-")}
                      </span>
                      <span className="mt-1 block text-xs text-muted-foreground">
                        {String(beat.camera ?? "-")}
                      </span>
                    </span>
                  </li>
                ))}
              </ol>
            </section>
            {panel.characters.length > 0 && (
              <section>
                <h3 className="text-sm font-semibold">{copy.actingDirection}</h3>
                <div className="mt-3 divide-y border-y">
                  {panel.characters.map((character) => {
                    const direction = acting.get(character);
                    if (!direction) return null;
                    return (
                      <div className="py-3" key={character}>
                        <p className="text-sm font-medium">{character}</p>
                        <dl className="mt-2 grid gap-3 sm:grid-cols-3 xl:grid-cols-1 2xl:grid-cols-3">
                          <PanelSpec label={copy.emotion} value={direction.emotion} />
                          <PanelSpec label={copy.action} value={direction.action} />
                          <PanelSpec label={copy.expression} value={direction.expression} />
                        </dl>
                      </div>
                    );
                  })}
                  {undirected.length > 0 && (
                    <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1 py-3">
                      <span className="text-sm font-medium">
                        {undirected.join(" · ")}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {tools.noActingNotes}
                      </span>
                    </p>
                  )}
                </div>
              </section>
            )}
          </div>
          <section className="mt-7 grid gap-6 border-t pt-5 md:grid-cols-2">
            <StateDetails label={tools.startState} state={panel.startState} />
            <StateDetails label={tools.endState} state={panel.endState} />
          </section>
        </TabsContent>

        <TabsContent
          className="mt-0 min-h-0 overflow-y-auto py-5 pr-2"
          value="camera"
        >
          <section>
            <h3 className="text-sm font-semibold">{tools.cameraDesign}</h3>
            <dl className="mt-4 grid gap-x-8 gap-y-5 sm:grid-cols-2 xl:grid-cols-4">
              <PanelSpec
                label={copy.composition}
                value={photography.composition}
              />
              <PanelSpec
                label={copy.focalLength}
                value={photography.focalLength}
              />
              <PanelSpec
                label={copy.cameraPosition}
                value={photography.cameraPosition}
              />
              <PanelSpec label={copy.cameraAngle} value={photography.camera} />
              <PanelSpec label={copy.cameraMove} value={panel.cameraMove} />
              <PanelSpec label={copy.lighting} value={photography.lighting} />
              <PanelSpec
                label={copy.depthOfField}
                value={photography.depthOfField}
              />
              <PanelSpec label={copy.colorTone} value={photography.colorTone} />
            </dl>
          </section>
          <section className="mt-7 border-t pt-5">
            <h3 className="text-sm font-semibold">{tools.worldContext}</h3>
            <dl className="mt-4 grid gap-x-8 gap-y-5 sm:grid-cols-2 xl:grid-cols-4">
              <PanelSpec
                label={tools.realm}
                value={recordText(panel.worldContext.realm)}
              />
              <PanelSpec
                label={tools.technique}
                value={recordText(panel.worldContext.technique)}
              />
              <PanelSpec
                label={tools.powerRule}
                value={recordText(panel.worldContext.powerRule)}
              />
              <PanelSpec
                label={tools.environmentScale}
                value={recordText(panel.worldContext.environmentScale)}
              />
            </dl>
          </section>
        </TabsContent>

        <TabsContent
          className="mt-0 min-h-0 overflow-y-auto py-5 pr-2"
          value="prompts"
        >
          <div className="grid gap-7 lg:grid-cols-2">
            <PromptBlock label={tools.imagePrompt} value={panel.imagePrompt} />
            <PromptBlock label={tools.videoPrompt} value={panel.videoPrompt} />
          </div>
          <section className="mt-7 grid gap-7 border-t pt-5 lg:grid-cols-2">
            <CueList
              cues={panel.vfxCues}
              label={tools.vfxCues}
              locale={locale}
              time={(cue) => `${String(cue.atSecond ?? "?")}s`}
            />
            <CueList
              cues={panel.sfxCues}
              label={tools.sfxCues}
              locale={locale}
              time={(cue) =>
                `${String(cue.startSecond ?? "?")}-${String(cue.endSecond ?? "?")}s`
              }
            />
          </section>
          {panel.sourceEvidence.length ? (
            <section className="mt-7 border-t pt-5">
              <h3 className="text-sm font-semibold">{tools.sourceEvidence}</h3>
              <div className="mt-3 space-y-3">
                {panel.sourceEvidence.map((evidence) => (
                  <p
                    className="border-l-2 pl-3 text-sm leading-6 text-muted-foreground"
                    key={evidence}
                  >
                    {evidence}
                  </p>
                ))}
              </div>
            </section>
          ) : null}
        </TabsContent>

        <TabsContent
          className="mt-0 min-h-0 overflow-y-auto py-5 pr-2"
          value="continuity"
        >
          {issues.length ? (
            <div className="space-y-3">
              {issues.map((issue, index) => (
                <Alert
                  key={`${issue.code}-${index}`}
                  variant={
                    issue.severity === "error" ? "destructive" : "default"
                  }
                >
                  <TriangleAlert />
                  <AlertTitle>{issue.entityName || issue.code}</AlertTitle>
                  <AlertDescription>
                    {issue.message}
                    {issue.suggestedFix ? (
                      <span className="mt-1 block">
                        {copy.suggestedFix}：{issue.suggestedFix}
                      </span>
                    ) : null}
                  </AlertDescription>
                </Alert>
              ))}
            </div>
          ) : (
            <div className="flex min-h-56 items-center justify-center gap-2 text-sm text-status-success">
              <CircleCheck className="size-4" />
              {tools.noContinuityIssues}
            </div>
          )}
        </TabsContent>
      </Tabs>
    </section>
  );
}

function PromptBlock({
  label,
  value,
}: {
  label: string;
  value: string | null;
}) {
  return (
    <section className="min-w-0">
      <h3 className="text-sm font-semibold">{label}</h3>
      <p className="mt-3 whitespace-pre-wrap wrap-anywhere border-y py-4 text-sm leading-6 text-foreground/90">
        {value ? <PromptText value={value} /> : "-"}
      </p>
    </section>
  );
}

function PanelSpec({
  label,
  value,
}: {
  label: string;
  value: string | null | undefined;
}) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-1 wrap-break-word text-sm">{value || "-"}</dd>
    </div>
  );
}

function StateDetails({
  label,
  state,
}: {
  label: string;
  state: Record<string, unknown>;
}) {
  return (
    <div>
      <h3 className="text-sm font-semibold">{label}</h3>
      <dl className="mt-3 grid gap-3 sm:grid-cols-2">
        {Object.entries(state).map(([key, value]) => (
          <PanelSpec key={key} label={key} value={String(value)} />
        ))}
      </dl>
    </div>
  );
}

function CueList({
  cues,
  label,
  locale,
  time,
}: {
  cues: Array<Record<string, unknown>>;
  label: string;
  locale: StudioLocale;
  time: (cue: Record<string, unknown>) => string;
}) {
  return (
    <div>
      <h3 className="text-sm font-semibold">{label}</h3>
      {cues.length ? (
        <ol className="mt-3 divide-y border-y">
          {cues.map((cue, index) => (
            <li
              className="grid gap-2 py-3 sm:grid-cols-[5rem_minmax(0,1fr)]"
              key={`${time(cue)}-${index}`}
            >
              <span className="font-mono text-xs text-muted-foreground">
                {time(cue)}
              </span>
              <span className="min-w-0">
                <span className="flex flex-wrap items-center gap-1.5">
                  <Badge variant="outline">
                    {cueLabel(
                      locale,
                      recordText(cue.phase) ||
                        recordText(cue.type) ||
                        recordText(cue.category),
                    )}
                  </Badge>
                  {cue.category ? (
                    <span className="text-xs text-muted-foreground">
                      {cueLabel(locale, recordText(cue.category))}
                    </span>
                  ) : null}
                </span>
                <span className="mt-1 block text-sm">
                  {recordText(cue.description) || "-"}
                </span>
              </span>
            </li>
          ))}
        </ol>
      ) : (
        <p className="mt-3 text-sm text-muted-foreground">-</p>
      )}
    </div>
  );
}

function recordText(value: unknown) {
  return typeof value === "string" && value.trim() ? value : undefined;
}

function cueLabel(locale: StudioLocale, value?: string) {
  if (!value) return "-";
  const labels: Record<string, readonly [string, string]> = {
    anticipation: ["起手", "Anticipation"],
    charge: ["蓄力", "Charge"],
    release: ["释放", "Release"],
    travel: ["传播 / 交锋", "Travel / exchange"],
    impact: ["命中", "Impact"],
    aftermath: ["受力 / 收势", "Aftermath"],
    skill_energy: ["技能能量", "Skill energy"],
    weapon_trail: ["武器轨迹", "Weapon trail"],
    shockwave: ["冲击波", "Shockwave"],
    explosion_debris: ["爆炸 / 破碎", "Explosion / debris"],
    elemental_spell: ["元素法术", "Elemental spell"],
    speed_afterimage: ["速度线 / 残影", "Speed / afterimage"],
    shield_barrier: ["护盾 / 结界", "Shield / barrier"],
    transformation_summon: ["变身 / 召唤", "Transformation / summon"],
    environment_interaction: ["环境交互", "Environment interaction"],
    foley: ["拟音", "Foley"],
    weapon: ["武器", "Weapon"],
    energy: ["能量", "Energy"],
    environment: ["环境", "Environment"],
    destruction: ["破坏", "Destruction"],
  };
  const label = labels[value];
  return label?.[locale === "en" ? 1 : 0] ?? value.replaceAll("_", " ");
}

function previsSpecLabel(
  copy: ReturnType<typeof getStudioCopy>,
  key: PrevisSpecKey,
) {
  if (key === "cameraMovement") return copy.cameraMove;
  if (key === "performance") return copy.actingDirection;
  return copy[key];
}

function WorkflowButtons({
  disabled,
  hasWorkflow,
  locale,
  onAction,
  onStart,
  status,
}: {
  disabled: boolean;
  hasWorkflow: boolean;
  locale: StudioLocale;
  onAction: (action: "cancel" | "continue" | "pause" | "resume") => void;
  onStart: () => void;
  status?: string;
}) {
  const copy = getStudioCopy(locale);
  if (status === "running") {
    return (
      <div className="flex gap-2">
        <Button
          disabled={disabled}
          onClick={() => onAction("pause")}
          size="sm"
          variant="outline"
        >
          <Pause className="size-4" />
          {copy.pauseWorkflow}
        </Button>
        <Button
          disabled={disabled}
          onClick={() => onAction("cancel")}
          size="sm"
          variant="outline"
        >
          <Ban className="size-4" />
          {copy.cancelWorkflow}
        </Button>
      </div>
    );
  }
  if (status === "queued" || status === "canceling") {
    return (
      <Button
        disabled={disabled || status === "canceling"}
        onClick={() => onAction("cancel")}
        size="sm"
        variant="outline"
      >
        <Ban className="size-4" />
        {copy.cancelWorkflow}
      </Button>
    );
  }
  if (status === "paused") {
    return (
      <div className="flex gap-2">
        <Button
          disabled={disabled}
          onClick={() => onAction("resume")}
          size="sm"
        >
          <Play className="size-4" />
          {copy.resumeWorkflow}
        </Button>
        <Button
          disabled={disabled}
          onClick={() => onAction("cancel")}
          size="sm"
          variant="outline"
        >
          <Ban className="size-4" />
          {copy.cancelWorkflow}
        </Button>
      </div>
    );
  }
  if (status === "failed" || status === "blocked") {
    return (
      <div className="flex flex-wrap gap-2">
        <Button
          disabled={disabled}
          onClick={() => onAction("continue")}
          size="sm"
        >
          <Play className="size-4" />
          {copy.continueWorkflow}
        </Button>
        <Button disabled={disabled} onClick={onStart} size="sm" variant="outline">
          <RotateCcw className="size-4" />
          {copy.rerunStoryboard}
        </Button>
      </div>
    );
  }
  return (
    <Button
      disabled={disabled}
      onClick={onStart}
      size="sm"
      variant={hasWorkflow ? "outline" : "default"}
    >
      {hasWorkflow ? (
        <RotateCcw className="size-4" />
      ) : (
        <Play className="size-4" />
      )}
      {hasWorkflow
        ? locale === "en"
          ? "Replan shots"
          : "重新拆镜"
        : locale === "en"
          ? "Plan shots"
          : "AI 拆镜"}
    </Button>
  );
}
