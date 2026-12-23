"use client";
import { useStudioCacheRevision } from "../hooks/use-studio-cache-revision";

import {
  Ban,
  Eye,
  CircleCheck,
  Clapperboard,
  GitBranch,
  Images,
  LoaderCircle,
  RotateCcw,
  Sparkles,
  Video,
} from "lucide-react";
import { resolveProjectModel } from "@/lib/model-catalog/choices";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { ShotGenerator } from "./shot-generator";
import { ShotMonitor } from "./shot-monitor";
import { ShotLinkage } from "../shot-linkage";
import { ShotContext } from "./shot-context";
import { ShotAssets } from "./shot-assets";
import { useShotAssets } from "./use-shot-assets";
import { ShotFramePicker } from "./shot-frame-picker";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { MediaTask } from "@/lib/media/task-contract";
import { cn } from "@/lib/utils";
import { VIDEO_PROMPT_FILL_TARGET } from "@/lib/workflow/contract";

import {
  controlStudioMediaTask,
  deleteStudioMediaAsset,
  fillStudioVideoPrompts,
  loadStudioProjectAssets,
  loadStudioDeliverables,
  loadStudioStoryboard,
  saveStudioStoryboard,
  selectStudioPanelMedia,
  uploadStudioPanelMedia,
} from "../api";
import { StatusIndicator } from "../components/status-indicator";
import { getStudioCopy } from "../i18n";
import {
  getTaskOutputRevision,
  runtimeStatusToStageStatus,
} from "../stage-state";
import type {
  ProjectMediaAsset,
  ProductionDeliverableCatalog,
  StudioLocale,
  StudioModelOption,
  StudioSelectionContext,
  StudioStoryboardData,
  StudioStoryboardPanel,
  WorkspaceSnapshot,
} from "../types";
import { BatchGenerationDialog } from "./generation-dialogs";
import { promptDraftKey, readPromptDraft } from "./shot-prompt-drafts";
import { VfxWorkspace } from "./vfx-workspace";
import { ShotContinuitySheet } from "./shot-continuity-sheet";
import {
  buildShotMediaCandidates,
  latestShotBatchProgress,
  latestPanelTasks,
  isShotTaskActive,
  shotBatchState,
  shotDurationChange,
  type ShotMediaCandidate,
  type ShotMediaKind,
} from "./shot-view-model";

export function ShotsWorkspace({
  draftOwner,
  initialKind = "video",
  initialPreview = false,
  onKindChange,
  onPreviewChange,
  onOpenAsset,
  onOpenAudio,
  focusedPanelId,
  onPanelChange,
  onEditStoryboard,
  onConfigure,
  analysisModels,
  episode,
  imageModels,
  locale,
  onContextChange,
  onRefresh,
  snapshot,
  videoModels,
}: {
  draftOwner?: string;
  initialKind?: ShotMediaKind;
  initialPreview?: boolean;
  onKindChange?: (kind: ShotMediaKind) => void;
  onPreviewChange?: (open: boolean) => void;
  onOpenAsset: (assetId: string, panelId: string, kind: ShotMediaKind) => void;
  onOpenAudio: (panelId: string, kind: ShotMediaKind) => void;
  focusedPanelId?: string;
  onPanelChange?: (id: string) => void;
  onEditStoryboard?: () => void;
  onConfigure?: () => void;
  analysisModels: StudioModelOption[];
  episode: WorkspaceSnapshot["project"]["episodes"][number];
  imageModels: StudioModelOption[];
  locale: StudioLocale;
  onContextChange: (selection?: StudioSelectionContext) => void;
  onRefresh: () => Promise<unknown> | void;
  snapshot: WorkspaceSnapshot;
  videoModels: StudioModelOption[];
}) {
  const copy = getStudioCopy(locale);
  const [storyboardData, setStoryboardData] =
    useState<StudioStoryboardData | null>(null);
  const [assets, setAssets] = useState<ProjectMediaAsset[]>([]);
  const [catalog, setCatalog] = useState<ProductionDeliverableCatalog | null>(null);
  const [catalogError, setCatalogError] = useState("");
  const [catalogRequest, setCatalogRequest] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [kind, setKind] = useState<ShotMediaKind>(initialKind);
  const [previewOpen, setPreviewOpen] = useState(initialPreview);
  const [modelIds, setModelIds] = useState({ image: "", video: "" });
  const [tab, setTab] = useState<ShotMediaKind | "vfx" | "continuity">(initialKind);
  const [selectedPanelId, setSelectedPanelId] = useState("");
  useEffect(() => {
    setKind(initialKind);
    setTab(current => !initialPreview && (current === "vfx" || current === "continuity") ? current : initialKind);
    setPreviewOpen(initialPreview);
  }, [initialKind, initialPreview]);

  const [checkedPanelIds, setCheckedPanelIds] = useState<string[]>([]);
  const [isUploading, setIsUploading] = useState(false);
  const [framePanelId, setFramePanelId] = useState("");
  const [isSelecting, setIsSelecting] = useState(false);
  const [busyTaskId, setBusyTaskId] = useState("");
  const [deletingAssetId, setDeletingAssetId] = useState("");
  const [batchAction, setBatchAction] = useState<"cancel" | "retry" | "">("");
  const [submittingPrompts, setSubmittingPrompts] = useState(false);
  const imageUploadInputRef = useRef<HTMLInputElement>(null);
  const videoUploadInputRef = useRef<HTMLInputElement>(null);
  const projectId = snapshot.project.id;
  const cacheRevision = useStudioCacheRevision();
  const revision = getTaskOutputRevision(snapshot.tasks) + snapshot.workflows
    .filter(run => run.episodeId === episode.id && (["script-to-storyboard", "episode-preproduction"].includes(run.workflowType) ||
      run.targetType === VIDEO_PROMPT_FILL_TARGET))
    .map(run => run.updatedAt).join("|");

  const load = useCallback(
    async (signal?: AbortSignal) => {
      setError(null);
      try {
        const [nextStoryboard, nextAssets] = await Promise.all([
          loadStudioStoryboard(projectId, episode.id, signal),
          loadStudioProjectAssets(projectId, signal),
        ]);
        if (!signal?.aborted) {
          setStoryboardData(nextStoryboard);
          setAssets(nextAssets);
        }
        return nextStoryboard;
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
    if (tab !== "vfx") return;
    const controller = new AbortController();
    setCatalogError("");
    void loadStudioDeliverables(projectId, controller.signal).then(result => {
      if (!controller.signal.aborted) setCatalog(result);
    }).catch(cause => {
      if (!controller.signal.aborted) setCatalogError(cause instanceof Error ? cause.message : copy.loadFailed);
    });
    return () => controller.abort();
  }, [projectId, tab, revision, catalogRequest, copy.loadFailed]);

  useEffect(() => {
    const controller = new AbortController();
    setIsLoading(true);
    void load(controller.signal);
    return () => controller.abort();
  }, [load, revision, cacheRevision]);

  const panels = useMemo(
    () => storyboardData?.storyboard?.panels ?? [],
    [storyboardData?.storyboard?.panels],
  );
  const batchState = useMemo(() => shotBatchState(panels, kind, assets, snapshot.tasks),
    [panels, kind, assets, snapshot.tasks]);
  function choosePanel(id: string) {
    setSelectedPanelId(id);
    onPanelChange?.(id);
  }
  const selectedPanel =
    panels.find((panel) => panel.id === (focusedPanelId || selectedPanelId)) ?? panels[0];
  const framePanel = framePanelId ? panels.find(panel => panel.id === framePanelId) : undefined;
  const shotAssets = useShotAssets(snapshot, selectedPanel, locale, imageModels, onRefresh);

  useEffect(() => {
    if (tab === "vfx") return;
    onContextChange(
      selectedPanel
        ? {
            id: selectedPanel.id,
            kind: "panel",
            label: `${copy.panel} ${String(selectedPanel.panelIndex + 1).padStart(2, "0")}`,
            metadata: {
              clipId: selectedPanel.clipId,
              mediaKind: kind,
              shotType: selectedPanel.shotType ?? "",
            },
          }
        : undefined,
    );
  }, [copy.panel, kind, onContextChange, selectedPanel, tab]);

  useEffect(() => {
    if (!panels.length) {
      setSelectedPanelId("");
      setCheckedPanelIds([]);
      return;
    }
    if (!panels.some((panel) => panel.id === selectedPanelId)) {
      setSelectedPanelId(panels[0].id);
    }
    setCheckedPanelIds((current) =>
      current.filter((id) => panels.some((panel) => panel.id === id)),
    );
  }, [panels, selectedPanelId]);

  const candidates = useMemo(
    () =>
      selectedPanel
        ? buildShotMediaCandidates(selectedPanel, kind, assets, snapshot.tasks)
        : [],
    [assets, kind, selectedPanel, snapshot.tasks],
  );
  const checkedPanels = useMemo(() => panels.filter((panel) =>
    checkedPanelIds.includes(panel.id),
  ), [checkedPanelIds, panels]);
  const batch = latestShotBatchProgress(snapshot.tasks, episode.id, kind);
  const checkedIds = new Set(checkedPanels.map(panel => panel.id));
  const taskScope = checkedIds.size
    ? snapshot.tasks.filter(task => task.targetId && checkedIds.has(task.targetId))
    : snapshot.tasks.filter(task => batch && task.batchId === batch.batchId);
  const latestCheckedTasks = latestPanelTasks(
    checkedIds.size ? checkedPanels.map(panel => panel.id) : panels.map(panel => panel.id),
    kind,
    taskScope,
  );
  const failedTasks = latestCheckedTasks.filter(
    (task) => task.status === "failed" && !isShotTaskActive(task),
  );
  const activeTasks = taskScope.filter(
    (task) =>
      task.targetType === "storyboard_panel" &&
      task.kind === kind &&
      isShotTaskActive(task),
  );
  const models = kind === "image" ? imageModels : videoModels;
  const preferredModel = modelIds[kind] || (kind === "image"
    ? snapshot.project.config?.storyboardModel : snapshot.project.config?.videoModel);
  const selectedModel = resolveProjectModel(models, preferredModel);
  const durationModel = kind === "video" ? selectedModel : undefined;

  async function refreshAll() {
    await Promise.all([load(), onRefresh()]);
  }

  async function upload(file: File, mediaKind: ShotMediaKind, target = selectedPanel) {
    if (!target) return;
    setIsUploading(true);
    try {
      await uploadStudioPanelMedia(
        projectId,
        episode.id,
        target.id,
        file,
        mediaKind,
      );
      toast.success(copy.mediaUploaded);
      await refreshAll();
      setFramePanelId("");
    } catch (requestError) {
      toast.error(
        requestError instanceof Error ? requestError.message : copy.actionFailed,
      );
    } finally {
      setIsUploading(false);
      const input =
        mediaKind === "image"
          ? imageUploadInputRef.current
          : videoUploadInputRef.current;
      if (input) input.value = "";
    }
  }

  async function selectCandidate(candidate: ShotMediaCandidate, target = selectedPanel) {
    if (!target || !candidate.assetId) return;
    setIsSelecting(true);
    try {
      await selectStudioPanelMedia(
        projectId,
        target.id,
        candidate.assetId,
        candidate.kind,
      );
      toast.success(copy.assetSelected);
      await refreshAll();
      setFramePanelId("");
    } catch (requestError) {
      toast.error(
        requestError instanceof Error ? requestError.message : copy.actionFailed,
      );
    } finally {
      setIsSelecting(false);
    }
  }

  async function savePromptDesign(mediaKind: ShotMediaKind, input: {
    details: NonNullable<StudioStoryboardPanel["imagePromptDesign"]> | null;
    mode: "reference" | "first-last";
    prompt: string;
  }) {
    if (!selectedPanel) throw new Error(copy.loadFailed);
    const { storyboard } = await loadStudioStoryboard(projectId, episode.id, undefined, true);
    const current = storyboard?.panels.find(panel => panel.id === selectedPanel.id);
    if (!storyboard || !current || current.updatedAt !== selectedPanel.updatedAt)
      throw new Error(locale === "en" ? "This shot changed. Reopen it before saving." : "此镜头已更新，请重新打开后保存。");
    const nextPanels = storyboard.panels.map((panel) =>
      panel.id === selectedPanel.id
        ? {
            ...panel,
            ...(mediaKind === "image"
              ? {
                  imagePrompt: input.prompt,
                  imagePromptDesign: input.details,
                }
              : input.mode === "first-last"
                ? {
                    firstLastFramePrompt: input.prompt,
                    firstLastFramePromptDesign: input.details,
                  }
                : {
                    videoPrompt: input.prompt,
                    videoPromptDesign: input.details,
                  }),
          }
        : panel,
    );
    const result = await saveStudioStoryboard(projectId, episode.id, {
      status: storyboard.status,
      sourceHash: storyboard.sourceHash,
      expectedVersion: storyboard.version,
      panels: nextPanels,
    });
    setStoryboardData(result);
    await onRefresh();
  }

  async function saveContinuityPanel(panel: StudioStoryboardPanel) {
    const fresh = await loadStudioStoryboard(projectId, episode.id, undefined, true);
    const current = fresh.storyboard?.panels.find(item => item.id === panel.id);
    if (!fresh.storyboard || !current) throw new Error(locale === "en" ? "This shot was deleted. Reload the contact sheet." : "该镜头已删除，请重新加载联系表。");
    if (current.updatedAt !== panel.updatedAt) throw new Error(locale === "en" ? "This shot changed in another editor. Reload before saving." : "该镜头已在其他位置修改，请重新加载后再保存。");
    await saveStudioStoryboard(projectId, episode.id, {
      status: fresh.storyboard.status,
      sourceHash: fresh.storyboard.sourceHash,
      expectedVersion: fresh.storyboard.version,
      panels: fresh.storyboard.panels.map(item => item.id === panel.id ? panel : item),
    });
    await onRefresh();
    await load();
  }

  async function controlTask(task: MediaTask, action: "cancel" | "retry") {
    setBusyTaskId(task.id);
    try {
      const result = await controlStudioMediaTask(task.id, action);
      if (action === "cancel" && result.task.cancellationPolicy?.provider === "cancellation_unsupported")
        toast.warning(copy.cancelProviderUnsupported);
      else toast.success(action === "cancel" ? copy.taskCanceled : copy.taskRetried);
      await refreshAll();
    } catch (requestError) {
      toast.error(
        requestError instanceof Error ? requestError.message : copy.actionFailed,
      );
    } finally {
      setBusyTaskId("");
    }
  }

  async function deleteCandidate(candidate: ShotMediaCandidate) {
    if (!candidate.assetId) return false;
    setDeletingAssetId(candidate.assetId);
    try {
      await deleteStudioMediaAsset(candidate.assetId);
      toast.success(copy.mediaDeleted);
      await refreshAll();
      return true;
    } catch (requestError) {
      toast.error(
        requestError instanceof Error ? requestError.message : copy.actionFailed,
      );
      return false;
    } finally {
      setDeletingAssetId("");
    }
  }

  async function controlBatch(action: "cancel" | "retry") {
    const targets = action === "cancel" ? activeTasks : failedTasks;
    if (!targets.length) return;
    setBatchAction(action);
    try {
      const results = await Promise.allSettled(
        targets.map((task) => controlStudioMediaTask(task.id, action)),
      );
      const completed = results.filter(
        (result) => result.status === "fulfilled",
      ).length;
      const providerWorkMayContinue = results.some(
        (result) => result.status === "fulfilled" && result.value.task.cancellationPolicy?.provider === "cancellation_unsupported",
      );
      if (completed) {
        if (action === "cancel" && providerWorkMayContinue) toast.warning(copy.cancelProviderUnsupported);
        else toast.success(
            (action === "cancel" ? copy.tasksCanceled : copy.tasksRetried).replace("{count}", String(completed)),
          );
      }
      if (completed !== results.length) toast.error(copy.actionFailed);
      await refreshAll();
    } finally {
      setBatchAction("");
    }
  }

  if (isLoading && !storyboardData) {
    return (
      <div className="flex h-full min-h-96 items-center justify-center text-muted-foreground">
        <LoaderCircle className="size-5 animate-spin" />
      </div>
    );
  }

  if (!storyboardData) {
    return (
      <div className="flex min-h-96 flex-col items-center justify-center gap-3 px-5 text-center">
        <p className="text-sm text-destructive">{error ?? copy.loadFailed}</p>
        <Button onClick={() => void load()} type="button" variant="outline">
          {copy.retry}
        </Button>
      </div>
    );
  }

  const allChecked =
    panels.length > 0 && checkedPanels.length === panels.length;

  const en = locale === "en";
  if (!selectedPanel) {
    const processing = ["queued", "running"].includes(storyboardData.progress?.status ?? "");
    return (
      <div className="flex size-full min-h-0 flex-col items-center justify-center gap-3 overflow-auto p-4 text-center">
        {processing ? <LoaderCircle className="size-5 animate-spin" /> : <Clapperboard className="size-6 text-muted-foreground" />}
        <p className="text-sm text-muted-foreground">{processing ? (en ? "Preparing storyboard…" : "正在生成分镜…") : (en ? "No shots in this episode yet" : "本集还没有分镜")}</p>
        {onEditStoryboard && <Button onClick={onEditStoryboard}>
          {processing ? (en ? "View progress" : "查看进度") : (en ? "Create shots from script" : "从剧本生成分镜")}
        </Button>}
      </div>
    );
  }
  const tools = tab === "continuity" || tab === "vfx";
  const frameUrl = assets.find(asset => asset.id === selectedPanel.imageAssetId)?.url;
  const tasks = new Map(latestPanelTasks(panels.map(panel => panel.id), kind, snapshot.tasks).map(task => [task.targetId, task]));
  const active = batchState.activePanelIds.has(selectedPanel.id);
  const fillOnly = checkedPanels.length === 0;
  const batchTargets = fillOnly ? batchState.missing : checkedPanels;
  const promptScope = fillOnly ? panels : checkedPanels;
  const promptModel = resolveProjectModel(analysisModels, snapshot.project.config?.analysisModel);
  const latestFills = new Map(snapshot.workflows.filter(run => run.episodeId === episode.id &&
    run.targetType === VIDEO_PROMPT_FILL_TARGET && run.targetId).toSorted((a, b) => a.createdAt.localeCompare(b.createdAt))
    .map(run => [run.targetId, run]));
  const promptPending = (id: string) => ["queued", "running", "paused", "canceling"].includes(latestFills.get(id)?.status ?? "");
  const promptsInFlight = promptScope.filter(panel => promptPending(panel.id)).length;
  const missingPrompts = promptScope.filter(panel => !panel.videoPrompt?.trim() && !promptPending(panel.id));
  const failedPrompts = missingPrompts.filter(panel => ["failed", "blocked"].includes(latestFills.get(panel.id)?.status ?? ""));
  async function fillPrompts() {
    if (!promptModel || submittingPrompts) return;
    const targets = missingPrompts.filter(panel =>
      !readPromptDraft(promptDraftKey({ draftOwner, projectId, episodeId: episode.id, kind: "video" }, panel.id, "reference")));
    if (targets.length < missingPrompts.length)
      toast.info(en ? "Shots with unsaved drafts were skipped." : "已跳过有未保存草稿的镜头。");
    if (!targets.length) return;
    setSubmittingPrompts(true);
    try {
      const result = await fillStudioVideoPrompts(projectId, episode.id, {
        panelIds: targets.slice(0, 50).map(panel => panel.id), channelId: promptModel.channelId, model: promptModel.modelId,
        locale: en ? "en" : "zh",
        ...(selectedModel && { target: { channelId: selectedModel.channelId, model: selectedModel.modelId } }),
      });
      if (result.failures.length) toast.warning(copy.batchSubmissionPartial
        .replace("{submitted}", String(result.count)).replace("{failed}", String(result.failures.length))
        .replace("{message}", result.failures[0].message));
      else if (result.count) toast.success(en ? `${result.count} prompts queued` : `已提交 ${result.count} 镜补词`);
      else toast.info(en ? "These shots already have prompts." : "这些镜头已有视频提示词。");
      await refreshAll();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : copy.actionFailed);
    } finally {
      setSubmittingPrompts(false);
    }
  }
  const adoptedCount = panels.filter(panel => kind === "image" ? panel.imageAssetId :
    panel.videoAssetId || (panel.videoSegments.length && panel.videoSegments.every(s => s.videoAssetId))).length;
  function switchMode(value: typeof tab) {
    setTab(value);
    setPreviewOpen(false);
    if (value === "image" || value === "video") {
      setKind(value);
      onKindChange?.(value);
    } else if (previewOpen) onPreviewChange?.(false);
  }

  return (
    <div className="@container flex size-full min-h-0 min-w-0 flex-col overflow-hidden">
      {error && <div role="alert" className="flex items-center gap-2 px-3 py-1 text-xs text-destructive">
        {error}<Button size="sm" variant="outline" onClick={() => void load()}>{copy.retry}</Button>
      </div>}
      <div className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b px-2 py-1.5 @min-[58rem]:px-3">
        {onEditStoryboard && <Button variant="ghost" size="sm" onClick={onEditStoryboard}>
          <Clapperboard className="hidden @min-[35rem]:block" />{en ? "Shot design" : "分镜设计"}
        </Button>}
        <Tabs value={tab} onValueChange={value => switchMode(value as typeof tab)} className="min-w-0">
          <TabsList className="h-9 max-w-full">
            <TabsTrigger value="video"><Video className="hidden @min-[35rem]:block" />{copy.videos}</TabsTrigger>
            <TabsTrigger value="image"><Images className="hidden @min-[35rem]:block" />{en ? "Frames" : "首帧图"}</TabsTrigger>
            <TabsTrigger value="continuity">{en ? "Continuity" : "连续性"}</TabsTrigger>
            <TabsTrigger value="vfx"><GitBranch className="hidden @min-[35rem]:block" />VFX</TabsTrigger>
          </TabsList>
        </Tabs>
        {!tools && (
          <>
            <Button variant={previewOpen ? "secondary" : "ghost"} size="sm" className="h-8 @min-[46rem]:hidden"
              aria-pressed={previewOpen} onClick={() => {
                setPreviewOpen(!previewOpen);
                onPreviewChange?.(!previewOpen);
              }}>
              <Eye />{previewOpen ? copy.shotEditPrompt : copy.shotPreviewAndAssets}
            </Button>
            <span className="ml-auto text-xs tabular-nums text-muted-foreground @min-[46rem]:px-1">
              {en ? "In use " : "已选用 "}{adoptedCount}/{panels.length}
            </span>
          </>
        )}
      </div>

      {tools ? (
        <div key={tab} className="studio-enter min-h-0 flex-1 overflow-auto p-4">
          {tab === "continuity" ? (
            <ShotContinuitySheet panels={panels} assets={assets} locale={locale} onSavePanel={saveContinuityPanel}
              onSelectPanel={choosePanel} onOpenShot={id => { choosePanel(id); switchMode("image"); }} />
          ) : catalogError ? (
            <div role="alert" className="flex flex-wrap items-center justify-center gap-3 py-8 text-sm">
              <span className="text-destructive">{catalogError}</span>
              <Button size="sm" variant="outline" onClick={() => setCatalogRequest(n => n + 1)}>{copy.retry}</Button>
            </div>
          ) : catalog ? (
              <VfxWorkspace
                assets={assets}
                catalog={catalog}
                episodeId={episode.id}
                imageModels={imageModels}
                locale={locale}
                onContextChange={onContextChange}
                onRefresh={async () => {
                  setCatalogRequest(n => n + 1);
                  await refreshAll();
                }}
                panels={panels}
                projectId={projectId}
                snapshot={snapshot}
                videoModels={videoModels}
              />
          ) : <LoaderCircle className="mx-auto my-10 size-5 animate-spin" />}
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col @min-[58rem]:flex-row">
          <aside className="flex min-h-0 min-w-0 shrink-0 flex-col border-b bg-sidebar @min-[58rem]:w-[clamp(12.5rem,19%,21rem)] @min-[58rem]:border-r @min-[58rem]:border-b-0">
            <div className="flex min-h-0 min-w-0 flex-1 @min-[58rem]:flex-col">
              <label className="flex shrink-0 items-center gap-2 px-2 py-3 text-xs text-muted-foreground @min-[58rem]:min-h-12 @min-[58rem]:border-b @min-[58rem]:px-4">
                <Checkbox checked={allChecked} indeterminate={!allChecked && checkedPanels.length > 0} aria-label={en ? "Select all" : "全选镜头"}
                  onCheckedChange={() => setCheckedPanelIds(allChecked ? [] : panels.map(panel => panel.id))} />
                <span className="hidden text-sm font-semibold text-foreground @min-[58rem]:inline">{en ? "Shots" : "镜头"}</span>
                <span className="tabular-nums">{checkedPanels.length ? checkedPanels.length + "/" : ""}{panels.length}</span>
              </label>
              <div className="flex min-h-0 min-w-0 flex-1 gap-1 overflow-x-auto overscroll-contain p-1 @min-[58rem]:flex-col @min-[58rem]:gap-0 @min-[58rem]:overflow-x-hidden @min-[58rem]:overflow-y-auto @min-[58rem]:p-2">
                {panels.map((panel, index) => {
                  const previous = panels[index - 1];
                  const start = !previous || panel.sceneNumber !== previous.sceneNumber ||
                    panel.locationName !== previous.locationName;
                  const scene = panel.sceneNumber == null ? "" : copy.shotScene.replace("{number}", String(panel.sceneNumber + 1));
                  return (
                    <Fragment key={panel.id}>
                      {start && (scene || panel.locationName) && (
                        <h3 className="hidden shrink-0 items-center gap-2 truncate px-2 pt-3 pb-1.5 text-xs font-medium text-muted-foreground first:pt-1.5 @min-[58rem]:flex">
                          {scene && <span className="shrink-0 tabular-nums">{scene}</span>}
                          {panel.locationName && <span className="truncate" title={panel.locationName}>{panel.locationName}</span>}
                          <span className="h-px flex-1 bg-border" />
                        </h3>
                      )}
                      <PanelRow panel={panel} locale={locale} checked={checkedIds.has(panel.id)} model={durationModel}
                        hasMedia={batchState.withMedia.has(panel.id)} partial={batchState.partial.has(panel.id)} kind={kind}
                        isSelected={panel.id === selectedPanel.id} task={tasks.get(panel.id)}
                        onSelect={() => choosePanel(panel.id)}
                        onCheckedChange={checked => setCheckedPanelIds(current => checked
                          ? [...new Set([...current, panel.id])] : current.filter(id => id !== panel.id))} />
                    </Fragment>
                  );
                })}
              </div>
            </div>
            <div className="shrink-0 space-y-1.5 border-t px-2 py-1.5 @min-[58rem]:space-y-2 @min-[58rem]:p-3" aria-label={en ? "Batch actions" : "批量操作"} role="group">
              <div className="flex flex-wrap items-center justify-between gap-x-2 text-xs text-muted-foreground tabular-nums">
                <span>{fillOnly
                  ? (en ? `${batchTargets.length} missing` : `待补 ${batchTargets.length} 镜`)
                  : (en ? `${checkedPanels.length} selected` : `已选 ${checkedPanels.length} 镜`)}</span>
                {!fillOnly && <button type="button" className="min-h-6 underline-offset-2 hover:underline" onClick={() => setCheckedPanelIds([])}>{en ? "Clear" : "清除选择"}</button>}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {activeTasks.length ? (
                  <Button
                    disabled={Boolean(batchAction)}
                    onClick={() => void controlBatch("cancel")}
                    size="sm"
                    type="button"
                    variant="outline"
                  >
                    {batchAction === "cancel" ? (
                      <LoaderCircle className="size-4 animate-spin" />
                    ) : (
                      <Ban className="size-4" />
                    )}
                    {copy.cancelActive} · {activeTasks.length}
                  </Button>
                ) : null}
                {failedTasks.length ? (
                  <Button
                    disabled={Boolean(batchAction)}
                    onClick={() => void controlBatch("retry")}
                    size="sm"
                    type="button"
                    variant="outline"
                  >
                    {batchAction === "retry" ? (
                      <LoaderCircle className="size-4 animate-spin" />
                    ) : (
                      <RotateCcw className="size-4" />
                    )}
                    {copy.retryFailed} · {failedTasks.length}
                  </Button>
                ) : null}
                <BatchGenerationDialog key={kind + selectedModel?.id + (fillOnly ? "-missing" : "-selected")}
                  defaultModelId={selectedModel?.id ?? ""}
                  videoDefaults={snapshot.project.config}
                  draftOwner={draftOwner}
                  allPanels={panels}
                  episodeId={episode.id}
                  kind={kind}
                  locale={locale}
                  models={models}
                  onCompleted={refreshAll}
                  panels={batchTargets}
                  projectId={projectId}
                  batchState={batchState}
                  fillOnly={fillOnly}
                  onOpenPanel={choosePanel}
                  trigger={
                    <Button size="sm" variant="default" type="button" disabled={!batchTargets.length} className="flex-1">
                      {kind === "image" ? (
                        <Images className="size-4" />
                      ) : (
                        <Video className="size-4" />
                      )}
                      {fillOnly
                        ? kind === "image"
                          ? en ? "Missing frames" : "补首帧"
                          : en ? "Missing videos" : "补视频"
                        : kind === "image" ? copy.generateSelectedImages : copy.generateSelectedVideos}
                      <span aria-hidden="true">·</span>
                      {batchTargets.length}
                    </Button>
                  }
                />
                {kind === "video" && <Button size="sm" variant="outline" type="button" onClick={() => void fillPrompts()}
                  disabled={submittingPrompts || !missingPrompts.length || !promptModel}
                  title={promptModel?.name ?? (en ? "Select a text model in project settings" : "在项目设置中配置文本模型")}>
                  {submittingPrompts ? <LoaderCircle className="animate-spin" /> : <Sparkles />}
                  {en ? "Fill prompts" : "补视频提示词"} · {Math.min(missingPrompts.length, 50)}
                </Button>}
              </div>
              {kind === "video" && (promptsInFlight > 0 || failedPrompts.length > 0) && (
                <p role="status" className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                  {promptsInFlight > 0 && (en ? `${promptsInFlight} prompts in progress` : `${promptsInFlight} 镜补词待完成`)}
                  {failedPrompts.length > 0 && <button type="button" className="text-destructive underline-offset-2 hover:underline"
                    onClick={() => choosePanel(failedPrompts[0].id)}>
                    {en ? `${failedPrompts.length} prompt failures` : `${failedPrompts.length} 镜补词失败`}
                  </button>}
                </p>
              )}
              {batch && fillOnly && <p role="status" className="text-xs tabular-nums text-muted-foreground">
                {en ? "Latest batch" : "最近一批"} {batch.succeeded}/{batch.total}
                {batch.pending > 0 && (en ? ` · ${batch.pending} pending` : ` · 待处理 ${batch.pending}`)}
                {batch.failed > 0 && (en ? ` · ${batch.failed} failed` : ` · 失败 ${batch.failed}`)}
                {batch.canceled > 0 && (en ? ` · ${batch.canceled} canceled` : ` · 已取消 ${batch.canceled}`)}
              </p>}
            </div>
          </aside>

          <input hidden accept="image/*" ref={imageUploadInputRef} type="file" onChange={event => {
            const file = event.target.files?.[0]; if (file) void upload(file, "image", framePanel);
          }} />
          <input hidden accept="video/*" ref={videoUploadInputRef} type="file" onChange={event => {
            const file = event.target.files?.[0]; if (file) void upload(file, "video");
          }} />
          {framePanel && (
            <ShotFramePicker
              panel={framePanel}
              locale={locale}
              candidates={buildShotMediaCandidates(framePanel, "image", assets, snapshot.tasks)}
              busy={isUploading || isSelecting}
              onClose={() => setFramePanelId("")}
              onUpload={() => imageUploadInputRef.current?.click()}
              onSelect={candidate => void selectCandidate(candidate, framePanel)}
              onEdit={() => {
                setFramePanelId("");
                if (framePanel.id !== selectedPanel.id) choosePanel(framePanel.id);
                switchMode("image");
              }}
            />
          )}
          <ShotGenerator
            key={kind + selectedPanel.id}
            assetRevision={shotAssets.selection}
            videoDefaults={snapshot.project.config}
            analysisPreference={snapshot.project.config.analysisModel}
            draftOwner={draftOwner}
            kind={kind}
            locale={locale}
            panel={selectedPanel}
            onConfigure={onConfigure}
            projectId={projectId}
            episodeId={episode.id}
            models={models}
            panels={panels}
            modelId={selectedModel?.id ?? ""}
            onModelChange={id => setModelIds(current => ({ ...current, [kind]: id }))}
            analysisModels={analysisModels}
            active={active}
            onChooseImage={setFramePanelId}
            onEditStoryboard={onEditStoryboard}
            onSave={input => savePromptDesign(kind, input)}
            onCompleted={refreshAll}
            previewOpen={previewOpen}
            context={
              <><ShotLinkage key={selectedPanel.id} projectId={projectId} panel={selectedPanel} locale={locale} onRefresh={refreshAll} />
              <ShotContext panel={selectedPanel} locale={locale} onOpenAudio={() => onOpenAudio(selectedPanel.id, kind)}>
                <ShotAssets data={shotAssets} onOpen={id => onOpenAsset(id, selectedPanel.id, kind)} />
              </ShotContext></>
            }
            monitor={
              <ShotMonitor panel={selectedPanel} kind={kind} locale={locale}
                frameUrl={frameUrl} candidates={candidates} busyTaskId={busyTaskId} deletingAssetId={deletingAssetId}
                isSelecting={isSelecting} uploading={isUploading} onDelete={deleteCandidate}
                onSelect={candidate => void selectCandidate(candidate)}
                onTaskAction={(task, action) => void controlTask(task, action)}
                onUpload={() => (kind === "image" ? imageUploadInputRef : videoUploadInputRef).current?.click()} />
            }
          />
        </div>
      )}
    </div>
  );
}

function PanelRow({
  checked,
  isSelected,
  locale,
  onCheckedChange,
  onSelect,
  panel,
  model,
  kind,
  hasMedia,
  partial,
  task,
}: {
  model?: StudioModelOption;
  kind: ShotMediaKind;
  hasMedia: boolean;
  partial: boolean;
  checked: boolean;
  isSelected: boolean;
  locale: StudioLocale;
  onCheckedChange: (checked: boolean) => void;
  onSelect: () => void;
  panel: StudioStoryboardPanel;
  task?: MediaTask;
}) {
  const copy = getStudioCopy(locale);
  const row = useRef<HTMLDivElement>(null);
  const change = shotDurationChange(panel.durationSeconds, model);
  const number = String(panel.panelIndex + 1).padStart(2, "0");
  const name = panel.cameraMove || panel.shotType || panel.locationName || copy.panel;
  const summary = panel.description || panel.videoPrompt || panel.imagePrompt || copy.panelDescription;
  const selected = kind === "image" ? panel.imageAssetId : panel.videoAssetId ||
    (panel.videoSegments.length && panel.videoSegments.every(s => s.videoAssetId));
  const en = locale === "en";
  useEffect(() => {
    const current = row.current;
    const list = current?.parentElement;
    if (!isSelected || !current || !list) return;
    // Keep the focused shot visible when the list changes axis or the task pane opens.
    const observer = new ResizeObserver(() => {
      current.scrollIntoView({ block: "nearest", inline: "nearest" });
    });
    observer.observe(list);
    return () => observer.disconnect();
  }, [isSelected]);
  return (
    <div
      ref={row}
      className={cn(
        "relative flex w-40 shrink-0 items-center gap-2 rounded-md px-2 transition-colors @min-[58rem]:w-full",
        isSelected
          ? "bg-accent before:absolute before:inset-y-2 before:left-0 before:w-0.5 before:rounded-full before:bg-primary"
          : "hover:bg-accent/60",
      )}
    >
      <Checkbox
        aria-label={`${copy.panel} ${panel.panelIndex + 1}`}
        checked={checked}
        onCheckedChange={onCheckedChange}
      />
      <button
        className="min-w-0 flex-1 rounded px-1 py-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        aria-label={[number, panel.locationName, panel.cameraMove || panel.shotType, panel.durationSeconds && panel.durationSeconds + "s"].filter(Boolean).join(" · ")}
        title={name + " · " + summary}
        aria-current={isSelected ? 'true' : undefined}
        onClick={onSelect}
        type="button"
      >
        <span className="flex items-baseline gap-2 text-sm font-medium">
          <span className={cn("shrink-0 text-xs tabular-nums", isSelected ? "text-primary" : "text-muted-foreground")}>{number}</span>
          <span className="min-w-0 flex-1 truncate">{name}</span>
          {panel.durationSeconds ? <span className="shrink-0 text-xs font-normal tabular-nums text-muted-foreground">{panel.durationSeconds}s</span> : null}
        </span>
        <span className="mt-0.5 block truncate text-xs leading-4 text-muted-foreground">{summary}</span>
        {change && <span className="mt-0.5 block text-xs text-status-warning">
          {change.length > 1
            ? (en ? change.length + " clips" : change.length + " 段") + (change.length <= 4 ? " · " + change.join(" + ") + "s" : "")
            : (en ? "Request " : "将生成 ") + change[0] + "s"}
        </span>}
        {hasMedia && !selected && <span className="mt-0.5 block text-xs text-status-info">
          {partial ? en ? "Partial" : "部分片段" : en ? "Choose a version" : "待选用"}
        </span>}
      </button>
      {selected && !(task && isShotTaskActive(task)) ? (
        <CircleCheck aria-label={en ? "In use" : "已选用"} className="size-3.5 shrink-0 text-status-success" />
      ) : task && (isShotTaskActive(task) || task.status === "failed") ? (
        <StatusIndicator
          compact
          locale={locale}
          status={runtimeStatusToStageStatus(task.status)}
        />
      ) : null}
    </div>
  );
}
