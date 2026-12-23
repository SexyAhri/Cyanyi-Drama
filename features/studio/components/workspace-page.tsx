"use client";

import { LinkageNavigation } from "../shot-linkage";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FolderX, LoaderCircle, RotateCcw } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import type { AuthUser } from "@/lib/server/auth";
import { cn } from "@/lib/utils";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { TooltipProvider } from "@/components/ui/tooltip";

import { StudioLocaleContext, useStudioLocale } from "../hooks/use-studio-locale";
import { projectModelKey, resolveProjectModel } from "@/lib/model-catalog/choices";
import { useStudioModels } from "../hooks/use-studio-models";
import { useStudioWideLayout } from "../hooks/use-studio-wide-layout";
import { useWorkspace } from "../hooks/use-workspace";
import { useWorkspaceNavigation, WorkspaceNavigationContext } from "../hooks/use-workspace-navigation";
import { getStudioCopy } from "../i18n";
import { AssetsWorkspace } from "../assets/assets-workspace";
import { AudioWorkspace } from "../audio/audio-workspace";
import { DeliveryWorkspace } from "../delivery/delivery-workspace";
import { ShotsWorkspace } from "../shots/shots-workspace";
import { StoryboardWorkspace } from "../storyboard/storyboard-workspace";
import {
  getSelectedEpisode,
  getStudioStageStates,
  STUDIO_STAGE_IDS,
} from "../stage-state";
import type {
  ProductionDeliverableCatalog,
  StudioSelectionContext,
  StudioStageId,
} from "../types";
import { StudioInspector, type InspectorTab } from "../inspector/studio-inspector";
import { StoryPackageReviewDialog } from "../inspector/story-package-review-dialog";
import { latestStoryPackage, pendingStoryReview, type StoryPackageTab } from "../inspector/story-package-review";
import { ScriptSetupDialog } from "../inspector/script-setup-dialog";
import { useDirectorSetup } from "../inspector/use-director-setup";
import type { StorySetup } from "@/lib/studio/production-input";
import { operationErrorMessage } from "../inspector/inspector-view-model";
import { workflowLabel } from "../workflow-labels";
import { EpisodeSidebar } from "./episode-sidebar";
import { StageNavigation } from "./stage-navigation";
import { ProjectStart, type ProjectDraft } from "../writing/project-start";
import { WorkspaceTopbar } from "./workspace-topbar";
import { WritingWorkspace } from "../writing/writing-workspace";
import {
  loadStudioDeliverables,
  updateStudioProjectConfig,
  startStudioStoryboardWorkflow,
} from "../api";
import { CanvasWorkspace } from "../canvas/canvas-workspace";
import { switchCanvasEpisode } from "../canvas/canvas-episode-navigation";
import { setStudioCacheScope } from "../request-cache";
import { rememberPosition } from "../workspace-position";

export function WorkspacePage(props: { projectId: string; user: AuthUser }) {
  return <WorkspaceProject key={props.user.id + ":" + props.projectId} {...props} />;
}

function WorkspaceProject({
  projectId,
  user,
}: {
  projectId: string;
  user: AuthUser;
}) {
  setStudioCacheScope(user.id);
  const { locale, toggleLocale } = useStudioLocale();
  const wideLayout = useStudioWideLayout();
  const copy = getStudioCopy(locale);
  const [episodesOpen, setEpisodesOpen] = useState(false);
  const [activityTab, setActivityTab] = useState<InspectorTab | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [directorModelId, setDirectorModelId] = useState("");
  const activityOpen = activityTab !== null;
  const [directoryHidden, setDirectoryHidden] = useState(false);
  const [openDirectory, setOpenDirectory] = useState(false);
  const [projectDraft, setProjectDraft] = useState<ProjectDraft>({});
  const [drafts, setDrafts] = useState<Record<string, string | undefined>>({});
  useEffect(() => {
    if (
      !projectDraft.name &&
      !projectDraft.text &&
      !projectDraft.idea &&
      !projectDraft.setup &&
      !Object.values(drafts).some((value) => value !== undefined)
    )
      return;
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = "";
    }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [drafts, projectDraft]);
  const [deliverables, setDeliverables] =
    useState<ProductionDeliverableCatalog | null>(null);
  const [canvasSelections, setCanvasSelections] = useState<
    StudioSelectionContext[]
  >([]);
  const selectCanvasNode = useRef<((nodeId: string) => void) | undefined>(
    undefined,
  );
  const editCanvasPanel = useRef<((nodeId: string) => void) | undefined>(
    undefined,
  );
  const [focus, setFocus] = useState<{ scope: string; selection?: StudioSelectionContext }>();
  const [pendingModel, setPendingModel] = useState<{ projectId: string; key: string }>();
  const modelSave = useRef(Promise.resolve());
  const [packageSync, setPackageSync] = useState<{
    key: string;
    error?: string;
  }>({ key: "" });
  const [packageSyncRevision, setPackageSyncRevision] = useState(0);
  const previousWorkflowSteps = useRef<Map<string, string> | null>(null);
  const beforeCanvasLeave = useRef<(() => Promise<boolean>) | undefined>(
    undefined,
  );
  const {
    analysisModels,
    audioModels,
    imageModels,
    lipSyncModels,
    videoModels,
    refresh: refreshModels,
  } = useStudioModels();
  const { createEpisode, error, isLoading, isRefreshing, refresh, snapshot } =
    useWorkspace(projectId);
  const navigation = useWorkspaceNavigation(user.id, projectId, snapshot);
  const { searchParams, read, replace, push } = navigation;

  const story = latestStoryPackage(deliverables);
  const pendingReviewId = pendingStoryReview(snapshot?.workflows ?? [], story);
  const [review, setReview] = useState<{ id: string; tab: StoryPackageTab }>();
  const reviewKey = `studio:story-review:${user.id}:${projectId}`;
  useEffect(() => {
    if (!pendingReviewId) return;
    try {
      if (localStorage.getItem(reviewKey) === pendingReviewId) return;
    } catch { /* The review still works without persistent browser storage. */ }
    setReview(current => current?.id === pendingReviewId ? current : { id: pendingReviewId, tab: "episode" });
  }, [pendingReviewId, reviewKey]);

  function closeStoryReview() {
    if (review) {
      try { localStorage.setItem(reviewKey, review.id); } catch { /* Storage is optional. */ }
    }
    setReview(undefined);
  }

  const dossierRevision =
    snapshot?.workflows
      .filter(
        (run) =>
          ["manuscript-analysis", "story-package-generation"].includes(
            run.workflowType,
          ) && run.status === "succeeded",
      )
      .map((run) => `${run.id}:${run.updatedAt}`)
      .join("|") ?? "";
  useEffect(() => {
    const controller = new AbortController();
    void loadStudioDeliverables(projectId, controller.signal)
      .then((catalog) => {
        if (!controller.signal.aborted) setDeliverables(catalog);
      })
      .catch(() => {
        if (!controller.signal.aborted) setDeliverables(null);
      });
    return () => controller.abort();
  }, [projectId, dossierRevision]);

  async function refreshStudioData() {
    const [result, catalog] = await Promise.all([
      refresh(),
      loadStudioDeliverables(projectId).catch(() => null),
    ]);
    if (catalog) setDeliverables(catalog);
    return result;
  }

  const requestedEpisodeId = searchParams.get("episode") ?? undefined;
  const focusOperationId =
    searchParams.get("task") ?? searchParams.get("run") ?? undefined;
  const canvasOpen = searchParams.get("view") === "canvas";
  const requestedStage = searchParams.get("stage") as StudioStageId | null;
  const activeStage =
    requestedStage && STUDIO_STAGE_IDS.includes(requestedStage)
      ? requestedStage
      : "writing";
  useEffect(() => {
    if (focusOperationId) setActivityTab("operations");
  }, [focusOperationId]);
  const directoryPinned =
    wideLayout &&
    !canvasOpen &&
    (activeStage === "writing" ? !directoryHidden : openDirectory);
  const selectedEpisode = snapshot
    ? getSelectedEpisode(snapshot.project.episodes, requestedEpisodeId)
    : undefined;
  const director = useDirectorSetup(
    user.id, projectId, snapshot, projectDraft, setProjectDraft, deliverables, selectedEpisode?.id,
  );
  useEffect(() => {
    if (snapshot?.project.id === projectId && selectedEpisode && requestedEpisodeId === selectedEpisode.id &&
        requestedStage === activeStage)
      rememberPosition(user.id, projectId, searchParams.toString());
  }, [activeStage, projectId, requestedEpisodeId, requestedStage, searchParams, selectedEpisode, snapshot?.project.id, user.id]);
  const packageEpisodeId =
    selectedEpisode?.activeSourceKind === "adapted" &&
    !snapshot?.readiness?.episodes[selectedEpisode.id]?.storyboard &&
    !snapshot?.readiness?.episodes[selectedEpisode.id]?.structuredScript
      ? selectedEpisode.id
      : undefined;
  const packageSourceId = selectedEpisode?.activeSourceId;
  const packageSyncKey = `${projectId}:${packageEpisodeId ?? ""}:${packageSourceId ?? ""}:${packageSyncRevision}`;
  const packageSyncPending = Boolean(
    packageEpisodeId && packageSync.key !== packageSyncKey,
  );
  useEffect(() => {
    if (!packageEpisodeId) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch(
          `/api/projects/${encodeURIComponent(projectId)}/episodes/${encodeURIComponent(packageEpisodeId)}/reuse-package`,
          {
            method: "POST",
            signal: controller.signal,
          },
        );
        const result = await response.json();
        if (!response.ok) throw new Error(result.message || "同步策划内容失败");
        if (result.synced) await refresh();
        if (!controller.signal.aborted) setPackageSync({ key: packageSyncKey });
      } catch (error) {
        if (!controller.signal.aborted)
          setPackageSync({
            key: packageSyncKey,
            error: error instanceof Error ? error.message : "同步策划内容失败",
          });
      }
    })();
    return () => controller.abort();
  }, [packageEpisodeId, packageSyncKey, projectId, refresh]);
  const stages = snapshot
    ? getStudioStageStates(snapshot, selectedEpisode?.id)
    : [];
  const selectedStage =
    stages.find((stage) => stage.id === activeStage) ?? stages[0];
  const scope = [selectedEpisode?.id, activeStage, canvasOpen].join(":");
  const selection = focus?.scope === scope ? focus.selection : undefined;
  const setSelection = useCallback((value?: StudioSelectionContext) => {
    setFocus({ scope, selection: value });
  }, [scope]);
  const inspectorContext = useMemo(
    () => ({
      episodeId: selectedEpisode?.id,
      selection,
      stageId: activeStage,
      view: canvasOpen ? ("canvas" as const) : ("workflow" as const),
      canvasNodeId:
        canvasOpen && typeof selection?.metadata?.canvasNodeId === "string"
          ? selection.metadata.canvasNodeId
          : undefined,
    }),
    [activeStage, selectedEpisode?.id, selection, canvasOpen],
  );

  const analysisKey = pendingModel?.projectId === projectId
    ? pendingModel.key : snapshot?.project.config.analysisModel;
  const analysisModelId = resolveProjectModel(analysisModels, analysisKey)?.id ?? "";

  function changeAnalysisModel(nextModelId: string) {
    const model = analysisModels.find((item) => item.id === nextModelId);
    if (!model) return;
    const pending = { projectId, key: projectModelKey(model) };
    setPendingModel(pending);
    // Serialize rapid selections so a slower first write cannot overwrite the last one.
    modelSave.current = modelSave.current.then(async () => {
      try {
        await updateStudioProjectConfig(projectId, { analysisModel: pending.key });
        await refresh();
      } catch (requestError) {
        toast.error(requestError instanceof Error ? requestError.message : copy.actionFailed);
      } finally {
        setPendingModel(current => current === pending ? undefined : current);
      }
    });
  }

  useEffect(() => {
    if (!snapshot) return;
    const current = new Map<string, string>();
    for (const workflow of snapshot.workflows) {
      for (const step of workflow.steps) {
        const state = `${step.status}:${step.attempt}`;
        current.set(step.id, state);
        const previous = previousWorkflowSteps.current?.get(step.id);
        if (
          previous &&
          previous !== state &&
          ["blocked", "failed"].includes(step.status)
        ) {
          const name = workflowLabel(locale, workflow.workflowType);
          const blocked = step.status === "blocked";
          const title = locale === "zh-CN"
            ? `${name}${blocked ? "暂时无法继续" : "失败"}`
            : `${name} ${blocked ? "is blocked" : "failed"}`;
          toast.error(title, {
            description: operationErrorMessage(step.error, locale),
            id: `workflow-failure-${step.id}-${step.attempt}`,
            action: {
              label: locale === "zh-CN" ? "查看任务" : "View task",
              onClick: async () => {
                const params = new URLSearchParams(read() ?? "");
                if (workflow.episodeId && workflow.episodeId !== params.get("episode")) {
                  if (beforeCanvasLeave.current && !(await beforeCanvasLeave.current())) return;
                  params.set("episode", workflow.episodeId);
                  params.delete("panel");
                  params.delete("scene");
                  params.delete("asset");
                  params.delete("fromShot");
                  params.delete("media");
                  params.delete("preview");
                  setCanvasSelections([]);
                }
                params.delete("run");
                params.set("task", step.id);
                setActivityTab("operations");
                replace(params);
              },
            },
          });
        }
      }
    }
    previousWorkflowSteps.current = current;
  }, [locale, read, replace, snapshot]);

  function closeActivity() {
    selectActivity(null);
  }

  function discussSetup(_brief: string, setup: StorySetup) {
    director.apply(setup, "discuss");
    selectActivity("agent");
  }

  function discussText(text: string) {
    director.quote(locale === "en"
      ? "Help me refine this passage. Suggest changes in the chat.\n\n" + text
      : "请帮我推敲下面这段文字，先在对话里给修改建议。\n\n" + text);
    selectActivity("agent");
  }

  function selectActivity(tab: InspectorTab | null) {
    setActivityTab(tab);
    if (!focusOperationId || tab === "operations") return;
    const params = new URLSearchParams(searchParams.toString());
    params.delete("task");
    params.delete("run");
    replace(params);
  }

  function showWorkspaceOnNarrowScreens(params: URLSearchParams) {
    if (!activityOpen || window.matchMedia("(min-width: 64rem)").matches) return;
    setActivityTab(null);
    params.delete("task");
    params.delete("run");
  }

  async function updateSelection(input: {
    episodeId?: string;
    stageId?: StudioStageId;
    panelId?: string;
    assetId?: string;
    returnToShot?: boolean;
    media?: "image" | "video";
    preview?: boolean;
  }) {
    if (beforeCanvasLeave.current && !(await beforeCanvasLeave.current()))
      return;
    const params = new URLSearchParams(searchParams.toString());
    params.delete("view");
    params.delete("task");
    params.delete("run");
    params.delete("asset");
    params.delete("fromShot");
    const returning = input.stageId === "shots" && searchParams.has("fromShot") && !input.panelId && !input.episodeId;
    if (input.preview ?? ((input.returnToShot || returning) && params.get("preview") === "1")) params.set("preview", "1");
    else params.delete("preview");
    if (input.assetId) params.set("asset", input.assetId);
    if (input.returnToShot || (input.stageId === "audio" && input.panelId)) params.set("fromShot", "1");
    if (input.episodeId && input.episodeId !== selectedEpisode?.id) {
      params.set("episode", input.episodeId);
      params.delete("panel");
      params.delete("scene");
      params.delete("media");
    }
    if (input.media === "image") params.set("media", "image");
    else if (input.media === "video") params.delete("media");
    if (input.panelId) {
      params.set("panel", input.panelId);
      if (input.panelId !== selection?.id) params.delete("scene");
    } else if (selection?.kind === "panel" && (!input.episodeId || input.episodeId === selectedEpisode?.id)) {
      params.set("panel", selection.id);
    }
    if (input.episodeId === undefined && selection?.kind === "panel" &&
        params.get("panel") === selection.id && selection.metadata?.clipId !== undefined) {
      const clipId = selection.metadata?.clipId;
      if (typeof clipId === "string" && clipId) params.set("scene", clipId);
      else params.delete("scene");
    }
    if (input.stageId) params.set("stage", input.stageId);
    showWorkspaceOnNarrowScreens(params);
    setOpenDirectory(false);
    push(params);
  }

  async function changeCanvasView(open: boolean) {
    if (
      !open &&
      beforeCanvasLeave.current &&
      !(await beforeCanvasLeave.current())
    )
      return;
    const params = new URLSearchParams(searchParams.toString());
    if (open) params.set("view", "canvas");
    else params.delete("view");
    showWorkspaceOnNarrowScreens(params);
    if (selection?.kind === "panel") params.set("panel", selection.id);
    replace(params);
  }

  async function changeCanvasEpisode(episodeId: string) {
    if (
      !snapshot?.project.episodes.some((episode) => episode.id === episodeId) ||
      episodeId === selectedEpisode?.id
    )
      return;
    await switchCanvasEpisode(
      searchParams.toString(),
      episodeId,
      async () =>
        beforeCanvasLeave.current ? beforeCanvasLeave.current() : true,
      (query) => {
        setSelection(undefined);
        setCanvasSelections([]);
        replace(new URLSearchParams(query));
      },
    );
  }

  async function openPanel(panelId: string) {
    await updateSelection({ stageId: "shots", panelId });
  }

  function selectScene(clipId?: string, panelId?: string) {
    const params = new URLSearchParams(read() ?? "");
    if (clipId) {
      params.set("scene", clipId);
      if (panelId) params.set("panel", panelId);
      else params.delete("panel");
    } else params.delete("scene");
    replace(params);
  }
  function selectPanel(id: string) {
    const params = new URLSearchParams(read() ?? "");
    if (params.get("panel") === id) return;
    params.set("panel", id);
    params.delete("scene");
    replace(params);
  }

  function configureModel() {
    const params = new URLSearchParams(searchParams.toString());
    if (!analysisModels.length && user.role === "ADMIN") {
      window.open("/admin/channels", "_blank", "noopener,noreferrer");
      return;
    }
    if (!analysisModels.length) toast.info(locale === "en" ? "Ask an administrator to enable text models." : "暂无可用文本模型，请联系管理员开通。");
    params.set("settings", "preferences");
    replace(params);
  }

  function openActivity(runId: string) {
    setActivityTab("operations");
    const params = new URLSearchParams(read() ?? "");
    params.delete("task");
    params.set("run", runId);
    replace(params);
  }

  if (isLoading && !snapshot) {
    return (
      <div className="flex h-dvh items-center justify-center gap-2 bg-background text-sm text-muted-foreground">
        <LoaderCircle className="size-4 animate-spin" />
        {copy.loadingWorkspace}
      </div>
    );
  }

  if (!snapshot) {
    return (
      <div className="flex h-dvh items-center justify-center bg-background p-4">
        <Empty className="max-w-lg border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <FolderX />
            </EmptyMedia>
            <EmptyTitle>{copy.projectNotFound}</EmptyTitle>
            <EmptyDescription>{error ?? copy.loadFailed}</EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button onClick={() => void refresh()} variant="outline">
              <RotateCcw className="size-4" />
              {copy.retry}
            </Button>
          </EmptyContent>
        </Empty>
      </div>
    );
  }

  const ready =
    selectedEpisode && snapshot.readiness?.episodes[selectedEpisode.id];
  const studioTarget = ready?.storyboard ? "shots" : "storyboard";
  async function startShots(panelId?: string) {
    if (!selectedEpisode) return;
    if (!ready?.storyboard) {
      const model = analysisModels.find((item) => item.id === analysisModelId);
      if (!model) return configureModel();
      const result = await startStudioStoryboardWorkflow(
        projectId,
        selectedEpisode.id,
        {
          channelId: model.channelId,
          model: model.modelId,
          locale: locale === "en" ? "en" : "zh",
        },
      );
      toast.success(result.reused ? copy.workflowReused : copy.workflowStarted);
      await refreshStudioData();
    }
    await updateSelection({ stageId: studioTarget, panelId });
  }

  const episodeLabel = selectedEpisode
    ? locale === "en"
      ? "Ep. " + selectedEpisode.episodeNumber
      : "第 " + selectedEpisode.episodeNumber + " 集"
    : "";
  const episodeCreated = (episode: { id: string }) => {
    void updateSelection({ episodeId: episode.id, stageId: "writing" });
    setEpisodesOpen(false);
  };

  const sidebar = (
    <EpisodeSidebar
      createEpisode={createEpisode}
      locale={locale}
      models={analysisModels}
      onCreated={episodeCreated}
      onSelect={(episodeId) => {
        void updateSelection({ episodeId });
        setEpisodesOpen(false);
      }}
      onRefresh={refreshStudioData}
      selectedEpisodeId={selectedEpisode?.id}
      snapshot={snapshot}
      deliverables={deliverables}
      reviewTab={review?.id === story?.id ? review?.tab : undefined}
      onReviewStory={tab => {
        if (!story) return;
        setEpisodesOpen(false);
        setReview({ id: story.id, tab });
      }}
    />
  );

  return (
    <StudioLocaleContext.Provider value={locale}>
    <TooltipProvider>
      <div className="studio-shell flex h-dvh min-h-0 flex-col overflow-clip bg-background">
        <WorkspaceNavigationContext.Provider value={navigation}>
          <WorkspaceTopbar
            episodeName={
              selectedEpisode &&
              (selectedEpisode.name === episodeLabel ||
              selectedEpisode.name === "Episode " + selectedEpisode.episodeNumber
                ? episodeLabel
                : episodeLabel + " · " + selectedEpisode.name)
            }
            episodeId={selectedEpisode?.id}
            panelId={selection?.kind === "panel" ? selection.id : undefined}
            isRefreshing={isRefreshing}
            locale={locale}
            onLocaleChange={toggleLocale}
            activityTab={activityTab}
            onOpenActivity={tab => selectActivity(activityTab === tab ? null : tab)}
            onOpenEpisodes={() => {
              if (canvasOpen || !wideLayout || !selectedEpisode)
                setEpisodesOpen(true);
              else if (activeStage === "writing")
                setDirectoryHidden((value) => !value);
              else setOpenDirectory((value) => !value);
            }}
            onProjectConfigChange={() => Promise.all([refresh(), refreshModels()])}
            onRefresh={() => void Promise.all([refresh(), refreshModels()])}
            projectConfig={snapshot.project.config}
            projectId={projectId}
            projectName={snapshot.project.name}
            user={user}
          />
        </WorkspaceNavigationContext.Provider>

        <StageNavigation
          activeStage={activeStage}
          locale={locale}
          onSelect={(stageId) =>
            void updateSelection({
              stageId: stageId === "shots" ? studioTarget : stageId,
            })
          }
          stages={stages}
          canvasOpen={canvasOpen}
          onCanvas={() => void changeCanvasView(!canvasOpen)}
          hasEpisode={Boolean(selectedEpisode)}
        />
        <div className="relative flex min-h-0 flex-1">
          {wideLayout &&
          (selectedEpisode || deliverables?.deliverables.length) ? (
            <aside inert={!directoryPinned} className={cn("studio-dock shrink-0 overflow-hidden", directoryPinned ? "w-56" : "w-0")}>
              <div className="h-full w-56 border-r">{sidebar}</div>
            </aside>
          ) : null}

          <main className={cn("flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden", activityOpen && "max-lg:hidden")}>
            {activeStage === "storyboard" && !canvasOpen && selectedEpisode && (
              <div className="flex h-10 shrink-0 items-center gap-1 border-b bg-muted/20 px-3">
                {(["storyboard", "shots"] as const).map((stageId) => (
                  <Button
                    size="sm"
                    key={stageId}
                    variant={activeStage === stageId ? "secondary" : "ghost"}
                    aria-pressed={activeStage === stageId}
                    onClick={() => void updateSelection({ stageId })}
                  >
                    {stageId === "storyboard"
                      ? locale === "en"
                        ? "Shot design"
                        : "分镜设计"
                      : locale === "en"
                        ? "Produce"
                        : "视频制作"}
                  </Button>
                ))}
                <span className="ml-auto text-xs text-muted-foreground">
                  {ready?.panels
                    ? locale === "en"
                      ? ready.adoptedVideos + "/" + ready.panels + " videos"
                      : "已选用 " +
                        ready.adoptedVideos +
                        " / " +
                        ready.panels +
                        " 镜"
                    : null}
                </span>
              </div>
            )}
            <div
              key={(selectedEpisode?.id ?? "new") + (canvasOpen ? "canvas" : activeStage)}
              className={cn("studio-enter min-h-0 flex-1", canvasOpen ? "overflow-hidden" : "overflow-auto")}
            >
              {packageSync.error && packageSync.key === packageSyncKey && (
                <div
                  role="alert"
                  className="flex flex-wrap items-center gap-3 border-b px-5 py-3 text-sm"
                >
                  <p className="min-w-0 flex-1 text-destructive">
                    {packageSync.error}
                  </p>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setPackageSyncRevision((value) => value + 1)}
                  >
                    {copy.retry}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setActivityTab("operations")}
                  >
                    {locale === "en" ? "View tasks" : "查看制作任务"}
                  </Button>
                </div>
              )}
              {packageSyncPending && (activeStage !== "writing" || canvasOpen) ? (
                <div
                  className="flex min-h-64 items-center justify-center gap-2 text-sm text-muted-foreground"
                  role="status"
                >
                  <LoaderCircle className="size-4 animate-spin" />
                  {locale === "en"
                    ? "Connecting existing package material…"
                    : "正在接入已有场次、分镜提示词与台词…"}
                </div>
              ) : canvasOpen && selectedEpisode ? (
                <CanvasWorkspace
                  key={selectedEpisode.id}
                  projectId={projectId}
                  episodeId={selectedEpisode.id}
                  onSelectEpisode={changeCanvasEpisode}
                  imageModels={imageModels}
                  videoModels={videoModels}
                  lipSyncModels={lipSyncModels}
                  snapshot={snapshot}
                  locale={locale}
                  focusedPanelId={searchParams.get("panel") ?? undefined}
                  onContextChange={setSelection}
                  onSelectionsChange={setCanvasSelections}
                  registerSelectNode={(handler) => {
                    selectCanvasNode.current = handler;
                  }}
                  registerEditPanel={(handler) => {
                    editCanvasPanel.current = handler;
                  }}
                  onOpenStage={(stageId) => void updateSelection({ stageId })}
                  onOpenPanel={(panelId) => void openPanel(panelId)}
                  onRefresh={() => refresh()}
                  registerBeforeLeave={(handler) => {
                    beforeCanvasLeave.current = handler;
                  }}
                />
              ) : selectedStage?.id === "writing" && selectedEpisode ? (
                <WritingWorkspace
                  onDiscussText={discussText}
                  scriptSetup={<ScriptSetupDialog
                    locale={locale}
                    initialSetup={director.setup}
                    adoptedSetup={director.adopted}
                    projectArtStyle={snapshot.project.config.artStyle}
                    projectSeconds={snapshot.project.config.episodeTargetDurationSeconds}
                    applyLabel={locale === "en" ? "Discuss with director" : "带入导演助手"}
                    onApply={discussSetup}
                  />}
                  onSaveCopy={async (novelText) => {
                    const suffix = locale === "en" ? " (copy)" : "（修订稿）";
                    const copy = await createEpisode({
                      name:
                        selectedEpisode.name.slice(0, 160 - suffix.length) +
                        suffix,
                      novelText,
                    });
                    episodeCreated(copy);
                  }}
                  draft={drafts[selectedEpisode.id]}
                  onDraft={(value) =>
                    setDrafts((previous) => ({
                      ...previous,
                      [selectedEpisode.id]: value,
                    }))
                  }
                  onStartShots={startShots}
                  onActivity={openActivity}
                  focusedPanelId={searchParams.get("panel") ?? undefined}
                  focusedClipId={searchParams.get("scene") ?? undefined}
                  onSceneChange={selectScene}
                  syncing={packageSyncPending}
                  onConfigure={configureModel}
                  canContinueOriginal={
                    selectedEpisode.episodeNumber > 1 &&
                    Boolean(
                      deliverables?.deliverables.some((row) => {
                        const adoption = row.payload.adoption as
                          | { episodeIds?: string[] }
                          | undefined;
                        return (
                          row.payload.packageFormat ===
                            "cyanyi-story-package-v1" &&
                          ["approved", "locked"].includes(row.status) &&
                          adoption?.episodeIds?.includes(selectedEpisode.id)
                        );
                      }),
                    )
                  }
                  analysisModelId={analysisModelId}
                  onAnalysisModelChange={changeAnalysisModel}
                  episode={selectedEpisode}
                  locale={locale}
                  models={analysisModels}
                  onContextChange={setSelection}
                  onRefresh={() => refresh()}
                  snapshot={snapshot}
                />
              ) : selectedStage?.id === "assets" ? (
                <LinkageNavigation.Provider value={(episodeId, panelId, stageId) => void updateSelection({ episodeId, panelId, stageId })}>
                <AssetsWorkspace
                  episodeId={selectedEpisode?.id}
                  focusedAssetId={searchParams.get("asset") ?? undefined}
                  onSelectAsset={id => {
                    const params = new URLSearchParams(read() ?? "");
                    if (id) params.set("asset", id);
                    else params.delete("asset");
                    replace(params);
                  }}
                  onReturnShot={searchParams.has("fromShot") && searchParams.has("panel")
                    ? () => void updateSelection({ stageId: "shots" }) : undefined}
                  extractEpisodeId={
                    selectedEpisode?.novelText?.trim() &&
                    !ready?.structuredScript &&
                    !ready?.storyboard &&
                    drafts[selectedEpisode.id] === undefined
                      ? selectedEpisode.id
                      : undefined
                  }
                  modelId={analysisModelId}
                  onModelChange={changeAnalysisModel}
                  onConfigure={configureModel}
                  analysisModels={analysisModels}
                  imageModels={imageModels}
                  locale={locale}
                  onContextChange={setSelection}
                  onRefresh={refresh}
                  snapshot={snapshot}
                />
                </LinkageNavigation.Provider>
              ) : selectedStage?.id === "storyboard" && selectedEpisode ? (
                <StoryboardWorkspace
                  key={selectedEpisode.id}
                  onPanelChange={selectPanel}
                  onProduce={openPanel}
                  onConfigure={configureModel}
                  focusedPanelId={searchParams.get("panel") ?? undefined}
                  analysisModelId={analysisModelId}
                  models={analysisModels}
                  onAnalysisModelChange={changeAnalysisModel}
                  episode={selectedEpisode}
                  locale={locale}
                  onContextChange={setSelection}
                  onRefresh={() => refresh()}
                  snapshot={snapshot}
                />
              ) : selectedStage?.id === "shots" && selectedEpisode ? (
                <ShotsWorkspace
                  key={selectedEpisode.id}
                  draftOwner={user.id}
                  initialKind={searchParams.get("media") === "image" ? "image" : "video"}
                  initialPreview={searchParams.get("preview") === "1"}
                  onPreviewChange={open => {
                    const params = new URLSearchParams(read() ?? "");
                    if (open) params.set("preview", "1");
                    else params.delete("preview");
                    replace(params);
                  }}
                  onOpenAudio={(panelId, media) =>
                    void updateSelection({ stageId: "audio", panelId, media, returnToShot: true })}
                  onOpenAsset={(assetId, panelId, media) =>
                    void updateSelection({ stageId: "assets", assetId, panelId, media, returnToShot: true })}
                  onKindChange={kind => {
                    const params = new URLSearchParams(read() ?? "");
                    params.delete("preview");
                    if (kind === "video") params.delete("media");
                    else params.set("media", kind);
                    replace(params);
                  }}
                  onConfigure={configureModel}
                  onPanelChange={selectPanel}
                  onEditStoryboard={() =>
                    void updateSelection({ stageId: "storyboard" })
                  }
                  focusedPanelId={searchParams.get("panel") ?? undefined}
                  analysisModels={analysisModels}
                  episode={selectedEpisode}
                  imageModels={imageModels}
                  locale={locale}
                  onContextChange={setSelection}
                  onRefresh={refresh}
                  snapshot={snapshot}
                  videoModels={videoModels}
                />
              ) : selectedStage?.id === "audio" && selectedEpisode ? (
                <AudioWorkspace
                  key={selectedEpisode.id + (searchParams.get("panel") ?? "")}
                  focusedPanelId={searchParams.has("fromShot") ? searchParams.get("panel") ?? undefined : undefined}
                  onReturnShot={searchParams.has("fromShot") && searchParams.has("panel")
                    ? () => void updateSelection({ stageId: "shots" }) : undefined}
                  analysisModels={analysisModels}
                  audioModels={audioModels}
                  episode={selectedEpisode}
                  lipSyncModels={lipSyncModels}
                  locale={locale}
                  onContextChange={setSelection}
                  onRefresh={() => refresh()}
                  snapshot={snapshot}
                />
              ) : selectedStage?.id === "delivery" && selectedEpisode ? (
                <DeliveryWorkspace
                  onOpenPanel={(panelId, preview) => void updateSelection({
                    stageId: panelId ? "shots" : "storyboard", panelId, preview, media: "video",
                  })}
                  episode={selectedEpisode}
                  locale={locale}
                  onContextChange={setSelection}
                  onRefresh={() => refresh()}
                  snapshot={snapshot}
                  videoModels={videoModels}
                />
              ) : (
                <ProjectStart
                  savedSetup={director.setup}
                  onSaveSetup={setup => director.apply(setup, "save")}
                  onDiscuss={discussSetup}
                  onDiscussText={discussText}
                  draft={projectDraft}
                  onDraft={setProjectDraft}
                  snapshot={snapshot}
                  locale={locale}
                  models={analysisModels}
                  modelId={analysisModelId}
                  onModelChange={changeAnalysisModel}
                  createEpisode={createEpisode}
                  onCreated={episodeCreated}
                  onRefresh={refreshStudioData}
                  onActivity={openActivity}
                  onConfigure={configureModel}
                />
              )}
            </div>
          </main>

          <aside
            id="studio-activity"
            aria-label={
              locale === "en" ? "Director and tasks" : "导演助手与任务"
            }
            inert={!activityOpen}
            className={cn("studio-dock min-h-0 min-w-0 shrink-0 overflow-hidden bg-[var(--canvas)]",
              activityOpen ? expanded ? "w-full lg:w-[clamp(26rem,42vw,40rem)]" : "w-full lg:w-96" : "w-0 max-lg:hidden")}
          >
            <div className={cn("h-full w-full lg:border-l", expanded ? "lg:w-[clamp(26rem,42vw,40rem)]" : "lg:w-96")}>
              <StudioInspector
                visible={activityOpen}
                videoModel={resolveProjectModel(videoModels, snapshot.project.config.videoModel)}
                activeTab={activityTab ?? "agent"}
                onTabChange={selectActivity}
                onClose={closeActivity}
                expanded={expanded}
                onExpand={() => setExpanded(value => !value)}
                director={director}
                analysisModelId={directorModelId ? resolveProjectModel(analysisModels, directorModelId)?.id ?? "" : analysisModelId}
                context={inspectorContext}
                onLocate={(episodeId, panelId, stageId, focus) => void updateSelection({
                  ...focus, episodeId, panelId, stageId: stageId ?? (panelId ? "storyboard" : "writing"),
                })}
                locale={locale}
                models={analysisModels}
                onAnalysisModelChange={setDirectorModelId}
                onRefresh={refreshStudioData}
                snapshot={snapshot}
                selections={canvasOpen ? canvasSelections : undefined}
                onEditContext={
                  canvasOpen
                    ? (item) => {
                        const nodeId = item.metadata?.canvasNodeId;
                        if (typeof nodeId === "string")
                          editCanvasPanel.current?.(nodeId);
                      }
                    : undefined
                }
                onSelectContext={(item) => {
                  const nodeId = item.metadata?.canvasNodeId;
                  if (canvasOpen && typeof nodeId === "string")
                    selectCanvasNode.current?.(nodeId);
                }}
                beforeSend={async () =>
                  !canvasOpen ||
                  !beforeCanvasLeave.current ||
                  (await beforeCanvasLeave.current())
                }
                beforeTool={async () => {
                  if (Object.values(drafts).some(value => value !== undefined)) {
                    toast.error(locale === "en" ? "Save your script edits before continuing." : "请先保存未提交的剧本修改，再继续操作。");
                    return false;
                  }
                  return !beforeCanvasLeave.current || await beforeCanvasLeave.current();
                }}
                focusOperationId={focusOperationId}
              />
            </div>
          </aside>
        </div>

        {story && review?.id === story.id && <StoryPackageReviewDialog
          key={story.id}
          projectId={projectId}
          deliverableId={story.id}
          deliverableTitle={story.title}
          storyPackage={story.payload.storyPackage}
          initialTab={review.tab}
          locale={locale}
          status={story.status}
          alreadyAdopted={Boolean(story.payload.adoption)}
          version={story.version}
          onAdopted={refreshStudioData}
          open
          onOpenChange={open => { if (!open) closeStoryReview(); }}
        />}
        <Sheet onOpenChange={setEpisodesOpen} open={episodesOpen}>
          <SheetContent className="w-[min(88vw,22rem)] gap-0 p-0" side="left">
            <SheetHeader className="sr-only">
              <SheetTitle>{copy.episodes}</SheetTitle>
              <SheetDescription>{copy.selectEpisode}</SheetDescription>
            </SheetHeader>
            {sidebar}
          </SheetContent>
        </Sheet>
      </div>
    </TooltipProvider>
    </StudioLocaleContext.Provider>
  );
}
