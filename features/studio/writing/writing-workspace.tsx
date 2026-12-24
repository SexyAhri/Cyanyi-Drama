"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  BookOpenText,
  Clapperboard,
  ListOrdered,
  CircleAlert,
  FilePenLine,
  LoaderCircle,
  Maximize2,
  Minimize2,
  Save,
  X,
} from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { useScriptExcerpt } from "./use-script-excerpt";
import { ScriptEditor, type ScriptEditorHandle } from "./script-editor";
import { ScriptOutline } from "./script-outline";
import { scriptMarkup, type ScriptMarkup } from "./script-markup";
import type { EpisodeSourceVersionRecord } from "@/lib/projects/types";
import { cn } from "@/lib/utils";

import {
  activateStudioEpisodeSource,
  adaptStudioEpisode,
  controlStudioWorkflow,
  loadStudioEpisodeSources,
  loadStudioProductionData,
  loadStudioStoryboard,
  saveStudioStoryboard,
  startStoryToScriptWorkflow,
  updateStudioEpisode,
} from "../api";
import { formatStudioDate, getStudioCopy } from "../i18n";
import {
  getWorkflowContentRevision,
  getWritingWorkflowContentRevision,
  getWritingWorkflowRuns,
} from "../stage-state";
import type {
  EpisodeSourceListResult,
  ProductionClipRecord,
  StudioLocale,
  StudioModelOption,
  StudioSelectionContext,
  WorkspaceSnapshot,
} from "../types";
import { AdaptationDialog, type AdaptationRequest } from "./adaptation-dialog";
import { useStudioConfirmation } from "../components/use-studio-confirmation";
import { WritingFlowPanel } from "./writing-flow-panel";
import { insertSceneShot, sceneShotTarget } from "../storyboard/storyboard-view-model";
import { AddShotDialog } from "../storyboard/add-shot-dialog";
import { StoryResults, storySectionText, useStoryProgress, WritingFailure } from "./story-progress";

type AdaptationDraft = {
  episodeId: string;
  status: "running" | "failed";
  phase: "generating" | "saving";
  content: string;
  error?: string;
};

type SourceKind = EpisodeSourceListResult["activeSourceKind"];
type WritingTab = SourceKind | "screenplay";

export function getWritingView({
  tab, catalog, activeKind, selectedIds, savedText, novelText, adaptationDraft,
}: {
  tab: WritingTab;
  catalog: EpisodeSourceListResult | null;
  activeKind: SourceKind;
  selectedIds: Partial<Record<SourceKind, string>>;
  savedText: string;
  novelText: string;
  adaptationDraft: AdaptationDraft | null;
}) {
  const panes = (["original", "adapted"] as const).map((kind) => {
    const versions = (catalog?.sources ?? []).filter((source) => source.kind === kind);
    const source =
      versions.find((item) => item.id === selectedIds[kind]) ??
      versions.find((item) => item.id === catalog?.activeSourceId) ??
      versions[0];
    const blankSource = Boolean(
      kind === "original" && catalog && !catalog.activeSourceId && !savedText,
    );
    const isActive = source ? source.id === catalog?.activeSourceId : blankSource;
    const displayedText = isActive || (!catalog && kind === activeKind)
      ? novelText
      : (source?.content ?? "");
    return {
      kind, versions, source, isActive, blankSource, displayedText,
      adaptationDraft: kind === "adapted" ? adaptationDraft : null,
    };
  });
  const pane = panes.find((item) => item.kind === tab);
  // Scenes belong to the saved production script, independent of the draft being edited.
  const text = pane?.adaptationDraft?.content ?? pane?.displayedText ?? savedText;
  return { panes, selectedSourceIsActive: Boolean(pane?.isActive), displayedTextLength: text.length };
}

export function WritingWorkspace({
  scriptSetup,
  onDiscussText,
  draft,
  onDraft,
  onStartShots,
  onActivity,
  focusedPanelId,
  focusedClipId,
  syncing = false,
  onSceneChange,
  onConfigure,
  onSaveCopy,
  analysisModelId,
  canContinueOriginal = false,
  episode,
  locale,
  models,
  onAnalysisModelChange,
  onContextChange,
  onRefresh,
  snapshot,
}: {
  scriptSetup?: ReactNode;
  onDiscussText?: (text: string) => void;
  draft?: string;
  onDraft: (value?: string) => void;
  onStartShots: (panelId?: string) => Promise<void>;
  onActivity: (runId: string) => void;
  focusedPanelId?: string;
  focusedClipId?: string;
  syncing?: boolean;
  onSceneChange: (clipId?: string, panelId?: string) => void;
  onConfigure: () => void;
  onSaveCopy: (text: string) => Promise<void>;
  analysisModelId: string;
  canContinueOriginal?: boolean;
  episode: WorkspaceSnapshot["project"]["episodes"][number];
  locale: StudioLocale;
  models: StudioModelOption[];
  onAnalysisModelChange: (value: string) => void;
  onContextChange: (selection?: StudioSelectionContext) => void;
  onRefresh: () => Promise<unknown> | void;
  snapshot: WorkspaceSnapshot;
}) {
  const copy = getStudioCopy(locale);
  const { confirm, confirmationDialog } = useStudioConfirmation(locale);
  const [tab, setTab] = useState<WritingTab>(focusedClipId ? "screenplay" : episode.activeSourceKind);
  const [novelText, setNovelText] = useState(draft ?? episode.novelText ?? "");
  const [startingShots, setStartingShots] = useState(false);
  const hasShots = Boolean(
    snapshot.readiness?.episodes[episode.id]?.storyboard,
  );
  const en = locale === "en";
  const [savedText, setSavedText] = useState(episode.novelText ?? "");
  const serverTextRef = useRef({
    episodeId: episode.id,
    text: episode.novelText ?? "",
  });
  const [clips, setClips] = useState<ProductionClipRecord[]>([]);
  const [isLoadingClips, setIsLoadingClips] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [isActing, setIsActing] = useState(false);
  const [isLoadingSources, setIsLoadingSources] = useState(true);
  const [isActivatingSource, setIsActivatingSource] = useState(false);
  const [sourceRevision, setSourceRevision] = useState(0);
  const [adaptationDraft, setAdaptationDraft] =
    useState<AdaptationDraft | null>(null);
  const episodeIdRef = useRef(episode.id);
  const [sourceCatalog, setSourceCatalog] = useState<EpisodeSourceListResult | null>(null);
  const [selectedSourceIds, setSelectedSourceIds] = useState<
    Partial<Record<SourceKind, string>>
  >({});
  const workflows = snapshot.workflows.filter(
    (workflow) => workflow.episodeId === episode.id,
  );
  const { current: currentRun, adaptation: adaptationWorkflow, production: placementWorkflow } =
    getWritingWorkflowRuns(workflows);
  const workflowActive = Boolean(currentRun && ["queued", "running", "canceling", "paused"].includes(currentRun.status));
  const writingWorkflowRevision = getWritingWorkflowContentRevision(workflows);
  const placementWorkflowRevision =
    getWorkflowContentRevision(placementWorkflow);
  const isDirty = novelText !== savedText;
  const partialRun = adaptationWorkflow?.workflowType === "original-episode-generation" &&
    adaptationWorkflow.storyPhaseCount && adaptationWorkflow.status !== "succeeded" ? adaptationWorkflow : undefined;
  const progress = useStoryProgress(partialRun, locale);
  const [progressChoice, setProgressChoice] = useState<{ id: string; open: boolean }>();
  const showGenerated = partialRun && (progressChoice?.id === partialRun.id
    ? progressChoice.open
    : !isDirty && !savedText.trim() && !focusedClipId);
  const [compare, setCompare] = useState(false);
  const [writingFocus, setWritingFocus] = useState(false);
  async function startOriginal(input: AdaptationRequest) {
    setIsActing(true);
    try {
      const response = await fetch(
        `/api/projects/${encodeURIComponent(snapshot.project.id)}/episodes/${encodeURIComponent(episode.id)}/original`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(input),
        },
      );
      const result = await response.json();
      if (!response.ok) throw new Error(result.message ?? "续写任务提交失败");
      toast.success(
        locale === "en"
          ? "Original episode writing queued. See Tasks for progress."
          : "本集续写已提交，可在任务中查看进度。",
      );
      await onRefresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "续写任务提交失败");
    } finally {
      setIsActing(false);
    }
  }

  useEffect(() => {
    const nextText = episode.novelText ?? "";
    const previous = serverTextRef.current;
    setNovelText((current) =>
      episode.id !== previous.episodeId || current === previous.text
        ? nextText
        : current,
    );
    setSavedText(nextText);
    serverTextRef.current = { episodeId: episode.id, text: nextText };
  }, [episode.id, episode.novelText]);

  useEffect(() => {
    episodeIdRef.current = episode.id;
    setTab(current => current === "screenplay" ? current : episode.activeSourceKind);
    setSelectedSourceIds({});
    setAdaptationDraft(null);
  }, [episode.id, episode.activeSourceKind]);

  useEffect(() => {
    const controller = new AbortController();
    setIsLoadingSources(true);
    void loadStudioEpisodeSources(
      snapshot.project.id,
      episode.id,
      controller.signal,
    )
      .then(setSourceCatalog)
      .catch((error) => {
        if (!controller.signal.aborted)
          toast.error(error instanceof Error ? error.message : copy.loadFailed);
      })
      .finally(() => {
        if (!controller.signal.aborted) setIsLoadingSources(false);
      });
    return () => controller.abort();
  }, [
    copy.loadFailed,
    episode.id,
    snapshot.project.id,
    sourceRevision,
    writingWorkflowRevision,
  ]);

  useEffect(() => {
    const controller = new AbortController();
    setIsLoadingClips(true);
    void loadStudioProductionData(
      snapshot.project.id,
      episode.id,
      controller.signal,
    )
      .then((result) => { if (!controller.signal.aborted) setClips(result.clips); })
      .catch((error) => {
        if (!controller.signal.aborted) {
          toast.error(error instanceof Error ? error.message : copy.loadFailed);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setIsLoadingClips(false);
      });
    return () => controller.abort();
  }, [
    copy.loadFailed,
    episode.id,
    placementWorkflowRevision,
    syncing,
    writingWorkflowRevision,
    snapshot.project.id,
  ]);

  const selectedClip = clips.find((clip) => clip.id === focusedClipId) ??
    clips.find(clip => clip.storyboardPanels?.some(panel => panel.id === focusedPanelId)) ?? clips[0];
  const sceneTarget = selectedClip && tab === "screenplay" ? sceneShotTarget(selectedClip, focusedPanelId) : null;
  const missingSceneShots = hasShots && tab === "screenplay" && !!selectedClip && !sceneTarget;
  function selectScene(clip?: ProductionClipRecord) {
    onSceneChange(clip?.id, clip ? sceneShotTarget(clip, focusedPanelId)?.id : undefined);
  }

  useEffect(() => {
    onContextChange(
      selectedClip && tab === "screenplay" && !showGenerated
        ? {
            id: selectedClip.id,
            kind: "clip",
            label: selectedClip.summary,
            metadata: {
              clipIndex: selectedClip.clipIndex,
              shotCount: selectedClip.shotCount ?? 0,
            },
          }
        : undefined,
    );
  }, [onContextChange, selectedClip, tab, showGenerated]);

  const activeProductionSource = sourceCatalog?.sources.find(
    (source) => source.id === sourceCatalog.activeSourceId,
  );
  const isPackageSource = Boolean(
    activeProductionSource?.instructions?.startsWith("策划包 "),
  );
  const hasStructuredScript =
    clips.length > 0 && clips.every((clip) => Boolean(clip.screenplay));
  async function reusePackage() {
    setIsActing(true);
    try {
      const response = await fetch(
        `/api/projects/${snapshot.project.id}/episodes/${episode.id}/reuse-package`,
        { method: "POST" },
      );
      const result = await response.json();
      if (!response.ok) throw new Error(result.message);
      const production = await loadStudioProductionData(
        snapshot.project.id,
        episode.id,
      );
      setClips(production.clips);
      if (!result.synced && !production.clips.length) {
        toast.info(
          locale === "en"
            ? "The active script or downstream work has changed. Existing work was preserved; organize the current script if needed."
            : "当前制作稿或下游记录已变化，已保留现有工作；请按当前剧本整理场次。",
        );
      } else {
        toast.success(
          locale === "en"
            ? "Existing material is ready to review."
            : "已接入现有制作内容，可查看分镜。",
        );
      }
      await onRefresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : copy.actionFailed);
    } finally {
      setIsActing(false);
    }
  }

  const { panes, selectedSourceIsActive, displayedTextLength } = getWritingView({
    tab,
    catalog: sourceCatalog,
    activeKind: episode.activeSourceKind,
    selectedIds: selectedSourceIds,
    savedText,
    novelText,
    adaptationDraft: adaptationDraft?.episodeId === episode.id ? adaptationDraft : null,
  });

  const activePane = panes.find(pane => pane.kind === tab);
  const editor = useRef<ScriptEditorHandle>(null);
  const canFocus = !!activePane && !activePane.adaptationDraft && !showGenerated &&
    !!(activePane.source || activePane.blankSource);
  const focused = canFocus && writingFocus;
  useEffect(() => {
    if (!focused) return;
    function exitFocus(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
      const target = event.target;
      if (target !== document.body && !(target instanceof Element && target.closest("[data-writing-focus]"))) return;
      setWritingFocus(false);
      editor.current?.focus();
    }
    document.addEventListener("keydown", exitFocus);
    return () => document.removeEventListener("keydown", exitFocus);
  }, [focused]);
  const focusLabel = focused
    ? en ? "Exit focus mode" : "退出专注"
    : en ? "Focus mode" : "专注写作";
  function toggleFocus() {
    setWritingFocus(!focused);
    editor.current?.focus();
  }
  const markup = useScriptMarkup(activePane?.displayedText ?? "");
  const excerpt = useScriptExcerpt(
    markup.text, activePane?.source?.id ?? tab, locale,
    onDiscussText && (text => { setWritingFocus(false); onDiscussText(text); }),
  );
  const protectedSource = Boolean(
    sourceCatalog?.hasProduction || hasShots || clips.length,
  );
  const draftForShots = tab === "adapted" && !isLoadingSources && !activePane?.isActive &&
    !activePane?.adaptationDraft && !protectedSource && !isDirty && !workflowActive &&
    activePane?.source?.content.trim()
    ? activePane.source
    : undefined;
  const productionActionPending = isActing || isActivatingSource || startingShots;
  async function saveSource() {
    setIsSaving(true);
    try {
      if (protectedSource) {
        await onSaveCopy(novelText);
        onDraft();
        toast.success(en ? "Saved as a new episode" : "修订稿已另存为新集");
        return true;
      }
      const result = await updateStudioEpisode(
        snapshot.project.id,
        episode.id,
        {
          novelText,
        },
      );
      const persisted = result.episode.novelText ?? "";
      setNovelText(persisted);
      setSavedText(persisted);
      onDraft();
      setSelectedSourceIds({});
      toast.success(copy.saved);
      setSourceRevision((current) => current + 1);
      await onRefresh();
      return true;
    } catch (error) {
      toast.error(error instanceof Error ? error.message : copy.actionFailed);
      return false;
    } finally {
      setIsSaving(false);
    }
  }

  async function addSceneShot(prompt: string, durationSeconds: number) {
    if (!selectedClip) return;
    const projectId = snapshot.project.id;
    const { storyboard } = await loadStudioStoryboard(projectId, episode.id, undefined, true);
    if (!storyboard) throw new Error(en ? "Refresh the storyboard and try again." : "本集分镜已变更，请刷新后再试。");
    const panels = insertSceneShot(storyboard.panels, clips, selectedClip, prompt, durationSeconds);
    const saved = panels ? (await saveStudioStoryboard(projectId, episode.id, {
      expectedVersion: storyboard.version,
      sourceHash: storyboard.sourceHash,
      status: storyboard.status,
      panels,
    })).storyboard : storyboard;
    const panel = saved?.panels.find(item => item.clipId === selectedClip.id);
    if (!panel) throw new Error(copy.actionFailed);
    if (!panels) toast.info(en ? "This scene already has a shot. Opening it." : "本场已有镜头，已为你打开。");
    setClips(current => current.map(clip => ({
      ...clip,
      storyboardPanels: saved!.panels.filter(item => item.clipId === clip.id)
        .map(({ id, panelIndex }) => ({ id, panelIndex })),
    })));
    await onStartShots(panel.id);
    void onRefresh();
  }

  async function produceShots() {
    if (productionActionPending) return;
    if (draftForShots && !models.some((model) => model.id === analysisModelId)) {
      onConfigure();
      return;
    }
    setStartingShots(true);
    try {
      if (draftForShots && !(await activateSource(draftForShots))) return;
      if (!hasShots && isDirty && (protectedSource || !(await saveSource())))
        return;
      await onStartShots(sceneTarget?.id);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : copy.actionFailed);
    } finally {
      setStartingShots(false);
    }
  }

  async function activateSource(source: EpisodeSourceVersionRecord) {
    if (
      isDirty &&
      !(await confirm({
        title: en ? "Discard unsaved changes?" : "放弃未保存的修改？",
        description: en
          ? "Switching versions replaces your draft."
          : "采用其他版本会替换正在编辑的内容。",
        confirmLabel: en ? "Switch" : "切换版本",
      }))
    )
      return false;
    setIsActivatingSource(true);
    try {
      const { source: activated } = await activateStudioEpisodeSource(
        snapshot.project.id,
        episode.id,
        source.id,
      );
      setNovelText(activated.content);
      setSavedText(activated.content);
      onDraft();
      setSourceRevision((current) => current + 1);
      toast.success(copy.sourceActivated);
      await onRefresh();
      return true;
    } catch (error) {
      toast.error(error instanceof Error ? error.message : copy.actionFailed);
      return false;
    } finally {
      setIsActivatingSource(false);
    }
  }

  function startAdaptation(input: AdaptationRequest) {
    const requestEpisodeId = episode.id;
    setTab("adapted");
    setAdaptationDraft({
      episodeId: requestEpisodeId,
      status: "running",
      phase: "generating",
      content: "",
    });
    void adaptStudioEpisode(snapshot.project.id, requestEpisodeId, input, {
      onReset: () =>
        setAdaptationDraft((current) =>
          current?.episodeId === requestEpisodeId
            ? { ...current, status: "running", content: "", error: undefined }
            : current,
        ),
      onContent: (content) =>
        setAdaptationDraft((current) =>
          current?.episodeId === requestEpisodeId
            ? { ...current, status: "running", content, error: undefined }
            : current,
        ),
      onPhase: (phase) =>
        setAdaptationDraft((current) =>
          current?.episodeId === requestEpisodeId
            ? { ...current, status: "running", phase, error: undefined }
            : current,
        ),
      onWorkflowStarted: () => {
        void onRefresh();
      },
    })
      .then(async (result) => {
        if (episodeIdRef.current !== requestEpisodeId) return;
        setSelectedSourceIds((current) => ({
          ...current,
          adapted: result.source.id,
        }));
        setAdaptationDraft(null);
        setSourceRevision((current) => current + 1);
        toast.success(copy.adaptationCreated);
        await onRefresh();
      })
      .catch((error: unknown) => {
        if (episodeIdRef.current !== requestEpisodeId) return;
        const message =
          error instanceof Error ? error.message : copy.actionFailed;
        setAdaptationDraft((current) =>
          current?.episodeId === requestEpisodeId
            ? { ...current, status: "failed", error: message }
            : current,
        );
        toast.error(message);
      });
  }

  async function startWorkflow() {
    if (
      hasStructuredScript &&
      !(await confirm({
        title:
          locale === "en"
            ? "Reorganize the existing screenplay?"
            : "重新整理结构化剧本？",
        description:
          locale === "en"
            ? "This uses the selected model’s tokens or credits and updates structured scenes. Review downstream storyboards afterward."
            : "将消耗所选模型的 Token/额度，并更新场次结构。完成后请重新核对下游分镜。",
        confirmLabel:
          locale === "en" ? "Reorganize screenplay" : "确认并重新整理",
      }))
    )
      return;
    if (!savedText.trim() || isDirty) return;
    const model = models.find((item) => item.id === analysisModelId);
    if (!model) {
      toast.error(
        locale === "en"
          ? "Select an analysis model first"
          : "请先选择用于 AI 整理的分析模型",
      );
      return;
    }
    setIsActing(true);
    try {
      const result = await startStoryToScriptWorkflow(
        snapshot.project.id,
        episode.id,
        {
          locale: locale === "en" ? "en" : "zh",
          channelId: model.channelId,
          model: model.modelId,
        },
      );
      toast.success(result.reused ? copy.workflowReused : copy.workflowStarted);
      await onRefresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : copy.actionFailed);
    } finally {
      setIsActing(false);
    }
  }

  async function controlWorkflow(
    runId: string,
    action: "cancel" | "continue" | "pause" | "resume",
  ) {
    setIsActing(true);
    try {
      await controlStudioWorkflow(runId, action);
      await onRefresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : copy.actionFailed);
    } finally {
      setIsActing(false);
    }
  }

  const failedRun = currentRun && ["failed", "blocked"].includes(currentRun.status) ? currentRun : undefined;
  const otherPane = panes.find(p => p.kind !== tab && p.displayedText.trim());
  const comparing = compare && tab !== "screenplay" && otherPane && !showGenerated;
  const generated = progress.sections.find(section => section.id === "episode");
  const generatedText = generated && storySectionText({ ...generated, label: "" });
  function useGeneratedDraft() {
    if (!generatedText || !partialRun || isDirty || workflowActive) return;
    setNovelText(generatedText);
    onDraft(generatedText);
    setTab(episode.activeSourceKind);
    setSelectedSourceIds({});
    setProgressChoice({ id: partialRun.id, open: false });
  }

  return (
    <div
      data-writing-focus={focused || undefined}
      className={cn("mx-auto flex h-full min-h-[28rem] w-full flex-col px-3 py-3 sm:px-7 sm:py-5", !comparing && "max-w-6xl")}
    >
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
          <span className="truncate text-base font-semibold text-foreground">
            {episode.name}
          </span>
          <span className="shrink-0 tabular-nums">
            {(showGenerated ? generatedText?.length ?? 0 : displayedTextLength).toLocaleString()} {copy.wordCount}
          </span>
          <span className="hidden shrink-0 sm:inline">
            {copy.episodeTargetDuration.replace(
              "{seconds}",
              String(snapshot.project.config.episodeTargetDurationSeconds),
            )}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!showGenerated && !activePane?.adaptationDraft && excerpt.action}
          {!focused && scriptSetup}
          {showGenerated ? (
            !!generatedText && !workflowActive && !isDirty &&
            <Button size="sm" variant="outline" onClick={useGeneratedDraft}>
              {en ? "Edit as draft" : "用作编辑草稿"}
            </Button>
          ) : tab !== "screenplay" ? (
            <>
              {otherPane && (
                <Button className="hidden md:inline-flex" size="sm" variant="ghost"
                  aria-pressed={compare} onClick={() => setCompare(!compare)}>
                  {compare ? (en ? "Close comparison" : "收起对照") : (en ? "Compare" : "双栏对照")}
                </Button>
              )}
              {selectedSourceIsActive && isDirty && (
                <span role="status" className="text-xs text-muted-foreground">
                  {protectedSource
                    ? en
                      ? "Existing production stays with this episode"
                      : "保留原集及已制作内容"
                    : copy.unsavedChanges}
                </span>
              )}
              {selectedSourceIsActive &&
              !(
                tab === "adapted" && adaptationDraft?.episodeId === episode.id
              ) ? (
                <Button
                  disabled={
                    !isDirty ||
                    isSaving ||
                    workflowActive ||
                    (protectedSource && !novelText.trim())
                  }
                  onClick={() => void saveSource()}
                  size="sm"
                  type="button"
                >
                  {isSaving ? (
                    <LoaderCircle className="size-4 animate-spin" />
                  ) : (
                    <Save className="size-4" />
                  )}
                  {isSaving
                    ? copy.saving
                    : protectedSource
                      ? en
                        ? "Save as new episode"
                        : "另存为新集"
                      : copy.save}
                </Button>
              ) : null}
              {!focused && <AdaptationDialog
                originalContinuation={canContinueOriginal}
                hasProductionScript={
                  Boolean(savedText.trim()) &&
                  episode.activeSourceKind === "adapted"
                }
                defaultModelId={analysisModelId}
                disabled={
                  isDirty ||
                  isSaving ||
                  productionActionPending ||
                  workflowActive ||
                  adaptationDraft?.status === "running" ||
                  (!sourceCatalog?.sources.length && !canContinueOriginal)
                }
                locale={locale}
                models={models}
                onStart={
                  canContinueOriginal
                    ? (input) => void startOriginal(input)
                    : startAdaptation
                }
              />}
            </>
          ) : null}
        </div>
      </header>

      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <Tabs
          className="min-h-0 min-w-0 flex-1 gap-0 pt-2"
          onValueChange={(value) => {
            if (partialRun) setProgressChoice({ id: partialRun.id, open: value === "generated" });
            if (value === "generated") return;
            setTab(value as WritingTab);
            selectScene(value === "screenplay" ? selectedClip : undefined);
          }}
          value={showGenerated ? "generated" : tab}
        >
          <div className="flex shrink-0 items-center justify-between gap-1">
            <TabsList
              className="min-w-0 justify-start overflow-x-auto"
              variant="line"
            >
              <TabsTrigger value="original">
                <BookOpenText className="size-4" />
                {en ? "Original" : "原稿"}
              </TabsTrigger>
              {(canContinueOriginal ||
                adaptationDraft ||
                sourceCatalog?.sources.some((item) => item.kind === "adapted") ||
                tab === "adapted") && (
                <TabsTrigger value="adapted">
                  <FilePenLine className="size-4" />
                  {en ? "Adaptation" : "改编稿"}
                </TabsTrigger>
              )}
              {!focused && Boolean(clips.length || tab === "screenplay") && (
                <TabsTrigger value="screenplay">
                  <ListOrdered className="size-4" />
                  {en ? "Scenes" : "场次"}{isLoadingClips && !clips.length ? null : ` · ${clips.length}`}
                </TabsTrigger>
              )}
              {!focused && partialRun && (
                <TabsTrigger value="generated">
                  {en ? "Saved result" : "已生成"}{generated ? " · " + generated.items.length : ""}
                </TabsTrigger>
              )}
            </TabsList>
            <div className="flex shrink-0 items-center gap-1">
              {canFocus && markup.scenes.length > 0 && (
                <ScriptOutline
                  scenes={markup.scenes}
                  editor={editor}
                  disabled={workflowActive || isSaving}
                  locale={locale}
                />
              )}
              {canFocus && (
                <Button
                  type="button"
                  variant={focused ? "secondary" : "ghost"}
                  size="sm"
                  className="px-2 text-xs"
                  title={focused ? focusLabel + " (Esc)" : focusLabel}
                  aria-label={focusLabel}
                  aria-pressed={focused}
                  onClick={toggleFocus}
                >
                  {focused ? <Minimize2 /> : <Maximize2 />}
                  <span className={focused ? "" : "hidden sm:inline"}>{focusLabel}</span>
                </Button>
              )}
            </div>
          </div>
          {partialRun && (
            <TabsContent className="flex min-h-0 flex-col overflow-auto data-hidden:hidden" value="generated">
              <StoryResults progress={progress} locale={locale} />
            </TabsContent>
          )}
          {panes.map((pane) => (
            <TabsContent
              className={cn("mt-2 min-h-0 overflow-y-auto data-hidden:hidden", comparing && "md:grid md:grid-cols-2 md:gap-5")}
              key={pane.kind}
              value={pane.kind}
            >
              {comparing && (
                <div className="hidden min-h-0 flex-col gap-2 md:flex">
                  <span className="text-xs text-muted-foreground">{otherPane.kind === "original" ? copy.originalSource : copy.adaptedSource}</span>
                  <div className="min-h-0 flex-1 overflow-auto whitespace-pre-wrap break-words border-r pr-5 text-sm leading-8">{otherPane.displayedText}</div>
                </div>
              )}
              <SourceVersionPane
                {...pane}
                markup={markup}
                editor={pane.kind === tab ? editor : undefined}
                onExcerpt={excerpt.capture}
                isActivating={isActivatingSource}
                isLoading={!sourceCatalog && isLoadingSources}
                isSaving={isSaving || startingShots}
                locale={locale}
                onActivate={(next) => void activateSource(next)}
                onChange={(value) => {
                  setNovelText(value);
                  onDraft(value === savedText ? undefined : value);
                }}
                onDismissAdaptation={() => setAdaptationDraft(null)}
                onSelect={(sourceId) =>
                  setSelectedSourceIds((current) => ({
                    ...current,
                    [pane.kind]: sourceId,
                  }))
                }
                workflowActive={workflowActive}
              />
            </TabsContent>
          ))}
          <TabsContent
            className="mt-2 min-h-0 overflow-y-auto"
            value="screenplay"
          >
            <ScreenplayList
              clips={clips}
              emptyLabel={copy.noClips}
              isLoading={!clips.length && isLoadingClips}
              locale={locale}
              onSelect={(id) => selectScene(clips.find(clip => clip.id === id))}
              selectedClipId={selectedClip?.id}
            />
          </TabsContent>
        </Tabs>

        {failedRun && <WritingFailure run={failedRun} locale={locale} onActivity={onActivity} />}
        <div className={cn("shrink-0 flex-wrap items-center gap-2 pt-2", focused ? "hidden" : "flex")}>
          <WritingFlowPanel
            hasShots={hasShots}
            hasText={Boolean(savedText.trim())}
            editing={isDirty}
            onConfigure={onConfigure}
            hasStructuredScript={hasStructuredScript}
            isPackageSource={isPackageSource}
            onReusePackage={() => void reusePackage()}
            canReusePackage={!isDirty && !isLoadingClips}
            analysisModelId={analysisModelId}
            models={models}
            onAnalysisModelChange={onAnalysisModelChange}
            controllableWorkflow={workflowActive ? currentRun : failedRun}
            workflowActive={workflowActive}
            canStartPlacement={
              Boolean(savedText.trim()) &&
              !isDirty &&
              models.some((model) => model.id === analysisModelId)
            }
            isActing={productionActionPending}
            locale={locale}
            onControl={(runId, action) => void controlWorkflow(runId, action)}
            onStartPlacement={() => void startWorkflow()}
          />
          {!showGenerated && missingSceneShots && selectedClip && (
            <div className="ml-auto">
              <AddShotDialog key={selectedClip.id} sceneNumber={selectedClip.clipIndex + 1}
                locale={locale} disabled={isSaving || syncing || productionActionPending || workflowActive} onAdd={addSceneShot} />
            </div>
          )}
          {!showGenerated && !missingSceneShots && (hasShots || draftForShots || novelText.trim()) && <Button
            size="sm"
            className="ml-auto"
            disabled={
              productionActionPending ||
              syncing ||
              isSaving ||
              Boolean(
                !hasShots && !draftForShots &&
                (workflowActive ||
                  (protectedSource && isDirty) ||
                  !novelText.trim() ||
                  activePane?.adaptationDraft ||
                  (!selectedSourceIsActive && tab !== "screenplay")),
              )
            }
            onClick={() => void produceShots()}
          >
            {startingShots || syncing ? (
              <LoaderCircle className="animate-spin" />
            ) : (
              <Clapperboard />
            )}
            {syncing ? (en ? "Loading shots…" : "同步分镜中…") : hasShots
              ? en
                ? "Open shots"
                : "查看分镜"
              : isDirty && !protectedSource
                ? en
                  ? "Save & plan shots"
                  : "保存并 AI 拆镜"
                : draftForShots
                  ? en ? "Plan shots from this draft" : "用本稿拆镜"
                  : en ? "Plan shots with AI" : "AI 拆镜"}
          </Button>}
        </div>
      </div>
      {confirmationDialog}
    </div>
  );
}

function useScriptMarkup(text: string) {
  return useMemo(() => scriptMarkup(text), [text]);
}

function SourceVersionPane({
  markup,
  editor,
  onExcerpt,
  blankSource,
  isActive,
  adaptationDraft,
  isActivating,
  isLoading,
  isSaving,
  kind,
  locale,
  onActivate,
  onChange,
  onDismissAdaptation,
  onSelect,
  source,
  versions,
  workflowActive,
}: {
  onExcerpt: ReturnType<typeof useScriptExcerpt>["capture"];
  markup: ScriptMarkup;
  editor?: React.RefObject<ScriptEditorHandle | null>;
  blankSource: boolean;
  isActive: boolean;
  adaptationDraft: AdaptationDraft | null;
  isActivating: boolean;
  isLoading: boolean;
  isSaving: boolean;
  kind: "original" | "adapted";
  locale: StudioLocale;
  onActivate: (source: EpisodeSourceVersionRecord) => void;
  onChange: (value: string) => void;
  onDismissAdaptation: () => void;
  onSelect: (sourceId: string) => void;
  source?: EpisodeSourceVersionRecord;
  versions: EpisodeSourceVersionRecord[];
  workflowActive: boolean;
}) {
  const copy = getStudioCopy(locale);
  if (adaptationDraft)
    return (
      <StreamingAdaptationPane
        draft={adaptationDraft}
        locale={locale}
        onDismiss={onDismissAdaptation}
      />
    );
  if (isLoading)
    return (
      <div className="flex min-h-80 items-center justify-center text-muted-foreground">
        <LoaderCircle className="size-5 animate-spin" />
      </div>
    );
  if (!source && blankSource)
    return (
      <ScriptEditor
        ref={editor}
        markup={markup}
        className="h-full"
        placeholder={
          locale === "en"
            ? "Paste a script or novel excerpt…"
            : "粘贴本集剧本或小说原文…"
        }
        disabled={isSaving || workflowActive}
        aria-label={copy.originalSource}
        onSelect={onExcerpt}
        onChange={(event) => onChange(event.target.value)}
      />
    );
  if (!source)
    return (
      <div className="flex min-h-80 items-center justify-center border-y px-6 text-center text-sm text-muted-foreground">
        {kind === "adapted" ? copy.noAdaptedSource : copy.novelTextPlaceholder}
      </div>
    );

  return (
    <div className="flex h-full min-h-0 flex-col">
      {(versions.length > 1 || !isActive) && (
        <div className="flex flex-wrap items-center gap-2 py-2">
          <Select
            onValueChange={(value) => value && onSelect(value)}
            value={source.id}
          >
            <SelectTrigger className="h-8 w-full sm:w-64">
              <SelectValue>
                {copy.sourceVersion} {source.version} ·{" "}
                {formatStudioDate(locale, source.createdAt)}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {versions.map((version) => (
                <SelectItem key={version.id} value={version.id}>
                  {copy.sourceVersion} {version.version} ·{" "}
                  {formatStudioDate(locale, version.createdAt)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
            {isActive ? <Badge>{copy.productionSource}</Badge> : null}
            {!isActive ? (
              <Button
                disabled={isActivating || isSaving || workflowActive}
                onClick={() => onActivate(source)}
                size="sm"
                type="button"
              >
                {isActivating ? (
                  <LoaderCircle className="size-4 animate-spin" />
                ) : null}
                {copy.setProductionSource}
              </Button>
            ) : null}
          </div>
        </div>
      )}

      {kind === "adapted" && (source.title || source.summary) ? (
        <div className="py-3 text-sm in-data-writing-focus:hidden">
          {source.title ? (
            <p className="font-medium leading-6">{source.title}</p>
          ) : null}
          {source.summary ? (
            <p className="mt-1 line-clamp-2 leading-6 text-muted-foreground">
              {source.summary}
            </p>
          ) : null}
        </div>
      ) : null}

      <ScriptEditor
        ref={editor}
        markup={markup}
        aria-label={
          kind === "adapted" ? copy.adaptedSource : copy.originalSource
        }
        disabled={isSaving || workflowActive}
        readOnly={!isActive}
        onSelect={onExcerpt}
        onChange={(event) => onChange(event.target.value)}
        placeholder={copy.novelTextPlaceholder}
      />
    </div>
  );
}

function StreamingAdaptationPane({
  draft,
  locale,
  onDismiss,
}: {
  draft: AdaptationDraft;
  locale: StudioLocale;
  onDismiss: () => void;
}) {
  const copy = getStudioCopy(locale);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (draft.status !== "running" || !textareaRef.current) return;
    textareaRef.current.scrollTop = textareaRef.current.scrollHeight;
  }, [draft.content, draft.status]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex min-h-12 items-center gap-2 border-y py-3 text-sm">
        {draft.status === "running" ? (
          <LoaderCircle className="size-4 animate-spin text-primary" />
        ) : (
          <CircleAlert className="size-4 text-destructive" />
        )}
        <span className="font-medium">
          {draft.status === "running"
            ? adaptationPhaseLabel(copy, draft.phase)
            : copy.adaptationFailed}
        </span>
        <span className="ml-auto font-mono text-xs text-muted-foreground">
          {draft.content.length.toLocaleString()} {copy.wordCount}
        </span>
        {draft.status === "failed" ? (
          <Button
            aria-label={copy.close}
            onClick={onDismiss}
            size="icon-sm"
            title={copy.close}
            type="button"
            variant="ghost"
          >
            <X className="size-4" />
          </Button>
        ) : null}
      </div>
      {draft.status === "failed" && draft.error ? (
        <p className="border-b py-3 text-sm leading-6 text-destructive">
          {draft.error}
        </p>
      ) : null}
      {draft.content ? (
        <Textarea
          aria-busy={draft.status === "running"}
          aria-label={copy.adaptedSource}
          className="studio-manuscript mt-4 h-[min(56dvh,42rem)] min-h-80 resize-y overflow-y-auto rounded-md p-4 leading-7 field-sizing-fixed xl:min-h-0 xl:flex-1 xl:resize-none"
          readOnly
          ref={textareaRef}
          value={draft.content}
        />
      ) : (
        <div
          aria-busy={draft.status === "running"}
          className="mt-4 flex min-h-80 flex-1 items-center justify-center border-y px-6 text-center"
        >
          <div className="flex max-w-xs flex-col items-center gap-3 text-sm text-muted-foreground">
            {draft.status === "running" ? (
              <LoaderCircle className="size-5 animate-spin" />
            ) : (
              <CircleAlert className="size-5 text-destructive" />
            )}
            <p>{draft.error || copy.adaptationWaiting}</p>
          </div>
        </div>
      )}
    </div>
  );
}

function adaptationPhaseLabel(
  copy: ReturnType<typeof getStudioCopy>,
  phase: AdaptationDraft["phase"],
) {
  if (phase === "saving") return copy.adaptationSaving;
  return copy.adaptationGenerating;
}

export function ScreenplayList({
  clips,
  emptyLabel,
  isLoading,
  locale,
  onSelect,
  selectedClipId,
}: {
  clips: ProductionClipRecord[];
  emptyLabel: string;
  isLoading: boolean;
  locale: StudioLocale;
  onSelect: (clipId: string) => void;
  selectedClipId?: string;
}) {
  const activeScene = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!isLoading) activeScene.current?.scrollIntoView({ block: "nearest" });
  }, [isLoading, selectedClipId]);
  if (isLoading) {
    return (
      <div className="flex min-h-64 items-center justify-center text-muted-foreground">
        <LoaderCircle className="size-5 animate-spin" />
      </div>
    );
  }
  if (!clips.length) {
    return (
      <div className="flex min-h-64 items-center justify-center border-y px-6 text-center text-sm text-muted-foreground">
        {emptyLabel}
      </div>
    );
  }
  return (
    <div className="divide-y border-y">
      {clips.map((clip) => {
        const range = sceneShotTarget(clip)?.range;
        return (
        <article
          ref={clip.id === selectedClipId ? activeScene : undefined}
          className={cn(
            "px-3 py-5 transition-colors",
            clip.id === selectedClipId && "bg-muted/50",
          )}
          key={clip.id}
        >
          <button
            aria-pressed={clip.id === selectedClipId}
            className="flex w-full min-w-0 items-start gap-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
            onClick={() => onSelect(clip.id)}
            type="button"
          >
            <span className="mt-0.5 w-8 shrink-0 font-mono text-xs text-muted-foreground">
              {String(clip.clipIndex + 1).padStart(2, "0")}
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-baseline gap-x-2">
                <h3 className="text-sm font-semibold">{clip.summary}</h3>
                {clip.storyboardPanels ? (
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {range ? (locale === "en" ? "Shots " : "镜头 ") + range : locale === "en" ? "No shots" : "待拆镜"}
                  </span>
                ) : clip.shotCount != null && (
                  <span className="text-xs whitespace-nowrap text-muted-foreground tabular-nums">
                    {locale === "en"
                      ? `${clip.shotCount} ${clip.shotCount === 1 ? "shot" : "shots"}`
                      : `${clip.shotCount} 个镜头`}
                  </span>
                )}
              </div>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {[...clip.characters, ...clip.locations, ...clip.props].map(
                  (item) => (
                    <Badge key={item} variant="outline">
                      {item}
                    </Badge>
                  ),
                )}
              </div>
              <Screenplay screenplay={clip.screenplay} source={clip.content} />
              <p className="mt-3 text-[11px] text-muted-foreground">
                {formatStudioDate(locale, clip.updatedAt)}
              </p>
            </div>
          </button>
        </article>
        );
      })}
    </div>
  );
}

function Screenplay({
  screenplay,
  source,
}: {
  screenplay: string | null;
  source: string;
}) {
  const scenes = useMemo(() => parseScreenplay(screenplay), [screenplay]);
  if (!scenes.length) {
    return (
      <p className="mt-4 line-clamp-5 whitespace-pre-wrap text-sm leading-6 text-muted-foreground">
        {source}
      </p>
    );
  }
  return (
    <div className="mt-4 space-y-5 border-l pl-4">
      {scenes.map((scene, index) => (
        <section key={`${scene.heading}-${index}`}>
            {scene.heading && (
              <h4 className="font-mono text-xs font-semibold uppercase">
                {scene.heading}
              </h4>
            )}
          {scene.description ? (
            <p className="mt-2 text-sm leading-6 text-muted-foreground">
              {scene.description}
            </p>
          ) : null}
          <div className="mt-3 space-y-2 text-sm leading-6">
            {scene.lines.map((line, lineIndex) => (
              <p
                className={line.speaker ? "pl-5" : undefined}
                key={`${lineIndex}-${line.text}`}
              >
                {line.speaker ? (
                  <strong className="mr-2 font-medium">{line.speaker}</strong>
                ) : null}
                {line.text}
              </p>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

function parseScreenplay(value: string | null) {
  if (!value) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    if (
      !parsed ||
      typeof parsed !== "object" ||
      !Array.isArray((parsed as { scenes?: unknown }).scenes)
    ) {
      return [];
    }
    return (parsed as { scenes: unknown[] }).scenes.flatMap((scene) => {
      if (!scene || typeof scene !== "object") return [];
      const record = scene as Record<string, unknown>;
      const heading =
        record.heading && typeof record.heading === "object"
          ? (record.heading as Record<string, unknown>)
          : {};
      const content = Array.isArray(record.content) ? record.content : [];
      return [
        {
          heading: [heading.intExt, heading.location, heading.time === "未指定时间" ? "" : heading.time]
            .filter(
              (item): item is string =>
                typeof item === "string" && Boolean(item),
            )
            .join(". "),
          description:
            typeof record.description === "string" ? record.description : "",
          lines: content.flatMap((item) => {
            if (!item || typeof item !== "object") return [];
            const line = item as Record<string, unknown>;
            const text =
              typeof line.lines === "string"
                ? line.lines
                : typeof line.text === "string"
                  ? line.text
                  : "";
            return text
              ? [
                  {
                    speaker:
                      typeof line.character === "string" ? line.character : "",
                    text,
                  },
                ]
              : [];
          }),
        },
      ];
    });
  } catch {
    return [];
  }
}
