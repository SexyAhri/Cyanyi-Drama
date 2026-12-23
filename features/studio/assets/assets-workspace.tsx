"use client";
import { isAssetVisualProfileComplete } from "@/lib/assets/visual-profile";

import {
  Boxes,
  ArrowLeft,
  CheckSquare2,
  Download,
  ImagePlus,
  LoaderCircle,
  PackageOpen,
  Sparkles,
  Upload,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import type { MediaTask } from "@/lib/media/task-contract";
import { cn } from "@/lib/utils";
import { ExpandableDescription } from "../components/expandable-description";
import { peekStudioCache } from "../request-cache";
import { useStudioCacheRevision } from "../hooks/use-studio-cache-revision";

import {
  startStoryToScriptWorkflow,
  deleteStudioMediaAsset,
  loadStudioAssetCatalog,
  selectStudioAsset,
  uploadStudioAsset,
} from "../api";
import { getStudioCopy } from "../i18n";
import {
  getAssetCatalogWorkflowRevision,
  getTaskOutputRevision,
} from "../stage-state";
import type {
  ProjectAssetCatalog,
  ProjectMediaAsset,
  StudioLocale,
  StudioModelOption,
  StudioSelectionContext,
  WorkspaceSnapshot,
} from "../types";
import { ModelSelect } from "../components/model-select";
import { StatusIndicator } from "../components/status-indicator";
import { runtimeStatusToStageStatus } from "../stage-state";
import { AssetCandidateGrid, assetThumbnailGrid } from "./asset-candidates";
import {
  AssetEntityDialog,
  ExtractAssetsDialog,
  GenerateAssetDialog,
} from "./asset-dialogs";
import {
  buildAllAssetEntities,
  candidateSelection,
  latestEntityTask,
  type AssetFilter,
  getProjectSourceAssets,
  type StudioAssetCandidate,
  type StudioAssetEntity,
  type StudioAssetKind,
} from "./asset-view-model";
import { BatchVisualDesignDialog } from "./batch-visual-design-dialog";
import { VisualProfilePanel } from "./visual-profile-panel";
import { AssetFilters, AssetOverview, useAssetOverview } from "./asset-overview";
import { useAssetFill } from "./asset-fill-actions";
import { assetModelPreference } from "./asset-fill";
import { StorySectionText, useStoryProgress } from "../writing/story-progress";

type AssetTab = StudioAssetKind | "source" | "overview";

export function AssetsWorkspace({
  extractEpisodeId,
  episodeId,
  focusedAssetId,
  onSelectAsset,
  onReturnShot,
  modelId,
  onModelChange,
  onConfigure,
  analysisModels,
  imageModels,
  locale,
  onContextChange,
  onRefresh,
  snapshot,
}: {
  extractEpisodeId?: string;
  episodeId?: string;
  focusedAssetId?: string;
  onSelectAsset: (id?: string) => void;
  onReturnShot?: () => void;
  modelId: string;
  onModelChange: (id: string) => void;
  onConfigure: () => void;
  analysisModels: StudioModelOption[];
  imageModels: StudioModelOption[];
  locale: StudioLocale;
  onContextChange: (selection?: StudioSelectionContext) => void;
  onRefresh: () => Promise<unknown> | void;
  snapshot: WorkspaceSnapshot;
}) {
  const copy = getStudioCopy(locale);
  const cacheRevision = useStudioCacheRevision();
  const cacheUrl = `/api/projects/${encodeURIComponent(snapshot.project.id)}/asset-catalog`;
  const [catalog, setCatalog] = useState<ProjectAssetCatalog | null>(
    () => peekStudioCache<ProjectAssetCatalog>(cacheUrl) ?? null,
  );
  // Until adoption, show the written dossiers in otherwise empty asset tabs.
  // They have no production IDs and cannot be used for generation or selection yet.
  const story = snapshot.workflows.find(run => run.workflowType === "story-package-generation");
  const preview = useStoryProgress(
    catalog && (!catalog.characters.length || !catalog.locations.length || !catalog.props.length)
      ? story : undefined, locale,
  );
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(() => !peekStudioCache(cacheUrl));
  const [activeTab, setActiveTab] = useState<AssetTab>();
  const [filter, setFilter] = useState<AssetFilter>("all");
  const [checkedEntityIds, setCheckedEntityIds] = useState<string[]>([]);
  const [selectedSourceIds, setSelectedSourceIds] = useState<string[]>([]);
  const [extracting, setExtracting] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [isSelecting, setIsSelecting] = useState(false);
  const [deletingAssetId, setDeletingAssetId] = useState("");
  const uploadInputRef = useRef<HTMLInputElement>(null);
  const sourceInputRef = useRef<HTMLInputElement>(null);
  const projectId = snapshot.project.id;
  const revision = getTaskOutputRevision(snapshot.tasks);
  const workflowRevision = getAssetCatalogWorkflowRevision(snapshot.workflows);
  const sourceAssets = useMemo(
    () =>
      catalog
        ? getProjectSourceAssets(catalog, projectId).filter(
            (asset) => asset.kind === "image",
          )
        : [],
    [catalog, projectId],
  );

  const load = useCallback(
    async (signal?: AbortSignal) => {
      setError(null);
      try {
        const result = await loadStudioAssetCatalog(projectId, signal);
        if (!signal?.aborted) setCatalog(result);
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
    [copy.loadFailed, projectId],
  );

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load, revision, workflowRevision, cacheRevision]);

  const allEntities = useMemo(
    () => catalog ? buildAllAssetEntities(catalog, snapshot.project.config.artStyle, snapshot.tasks) : [],
    [catalog, snapshot.project.config.artStyle, snapshot.tasks],
  );
  const target = allEntities.find(entity => entity.id === focusedAssetId);
  const tab = target?.kind ?? activeTab ?? (allEntities.length ? "overview" : "character");
  const entities = useMemo(() => allEntities.filter(item => item.kind === tab), [tab, allEntities]);
  const selectedEntity = target?.kind === tab ? target : entities[0];
  const overview = useAssetOverview({
    entities: allEntities, projectId, tasks: snapshot.tasks, filter,
    episodeId: tab === "overview" ? episodeId : undefined,
  });
  const fill = useAssetFill({
    projectId, locale, config: snapshot.project.config, models: imageModels, tasks: snapshot.tasks,
    entities: tab === "overview" && !overview.pending && !error
      ? overview.groups[filter].map(item => item.entity) : [],
    onRefresh,
  });
  const openEntity = (kind: StudioAssetKind, id: string) => {
    setActiveTab(kind);
    onSelectAsset(id);
  };
  function changeTab(next: AssetTab) {
    setActiveTab(next);
    setCheckedEntityIds([]);
    onSelectAsset();
  }

  useEffect(() => {
    if (!isDomainAssetTab(tab)) {
      onContextChange(undefined);
      return;
    }
    onContextChange(
      selectedEntity
        ? {
            id: selectedEntity.id,
            kind: selectedEntity.kind,
            label: selectedEntity.name,
            metadata: {
              candidates: selectedEntity.candidates.length,
              visualProfileReady: isAssetVisualProfileComplete(
                selectedEntity.visualProfile,
              ),
            },
          }
        : undefined,
    );
  }, [onContextChange, selectedEntity, tab]);

  useEffect(() => {
    setCheckedEntityIds(current => current.length
      ? current.filter(id => entities.some(entity => entity.id === id))
      : current);
  }, [entities]);

  async function refreshAll() {
    await Promise.all([load(), onRefresh()]);
  }

  async function upload(file: File, entity?: StudioAssetEntity) {
    setIsUploading(true);
    try {
      const result = await uploadStudioAsset(projectId, {
        file,
        targetType: entity?.kind ?? "project",
        targetId: entity?.id ?? projectId,
      });
      if (entity?.kind === "prop") {
        await selectStudioAsset(projectId, {
          targetType: "prop",
          targetId: entity.id,
          assetId: result.asset.id,
        });
      }
      toast.success(copy.assetUploaded);
      await refreshAll();
    } catch (requestError) {
      toast.error(
        requestError instanceof Error
          ? requestError.message
          : copy.actionFailed,
      );
    } finally {
      setIsUploading(false);
      if (uploadInputRef.current) uploadInputRef.current.value = "";
      if (sourceInputRef.current) sourceInputRef.current.value = "";
    }
  }

  async function selectCandidate(candidate: StudioAssetCandidate) {
    if (!selectedEntity || !candidate.assetId) return;
    setIsSelecting(true);
    try {
      await selectStudioAsset(projectId, candidateSelection(selectedEntity, candidate));
      toast.success(copy.assetSelected);
      await refreshAll();
    } catch (requestError) {
      toast.error(
        requestError instanceof Error
          ? requestError.message
          : copy.actionFailed,
      );
    } finally {
      setIsSelecting(false);
    }
  }

  async function deleteCandidate(candidate: StudioAssetCandidate) {
    if (!candidate.assetId) return false;
    setDeletingAssetId(candidate.assetId);
    try {
      await deleteStudioMediaAsset(candidate.assetId);
      toast.success(copy.mediaDeleted);
      await refreshAll();
      return true;
    } catch (requestError) {
      toast.error(
        requestError instanceof Error
          ? requestError.message
          : copy.actionFailed,
      );
      return false;
    } finally {
      setDeletingAssetId("");
    }
  }

  const organizing =
    extracting ||
    snapshot.workflows.some(
      (run) =>
        run.episodeId === extractEpisodeId &&
        ["story-to-script", "episode-preproduction"].includes(
          run.workflowType,
        ) &&
        ["queued", "running", "canceling", "paused"].includes(run.status),
    );
  async function extractFromEpisode() {
    if (!extractEpisodeId || organizing) return;
    const model = analysisModels.find((item) => item.id === modelId);
    if (!model) return onConfigure();
    setExtracting(true);
    try {
      const run = await startStoryToScriptWorkflow(
        projectId,
        extractEpisodeId,
        {
          channelId: model.channelId,
          model: model.modelId,
          locale: locale === "en" ? "en" : "zh",
        },
      );
      toast.success(run.reused ? copy.workflowReused : copy.workflowStarted);
      await onRefresh();
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : copy.actionFailed);
    } finally {
      setExtracting(false);
    }
  }

  if (isLoading && !catalog) {
    return (
      <div className="flex h-full min-h-96 items-center justify-center text-muted-foreground">
        <LoaderCircle className="size-5 animate-spin" />
      </div>
    );
  }

  if (!catalog) {
    return (
      <div className="flex min-h-96 flex-col items-center justify-center gap-3 px-5 text-center">
        <p className="text-sm text-destructive">{error ?? copy.loadFailed}</p>
        <Button onClick={() => void load()} type="button" variant="outline">
          {copy.retry}
        </Button>
      </div>
    );
  }

  const imagePreference = (kind: StudioAssetKind) => assetModelPreference(kind, snapshot.project.config);
  const checkedEntities = entities.filter((entity) =>
    checkedEntityIds.includes(entity.id),
  );
  const drafts = {
    character: !catalog.characters.length && preview.sections.find(section => section.id === "characters"),
    location: !catalog.locations.length && preview.sections.find(section => section.id === "locations"),
    prop: !catalog.props.length && preview.sections.find(section => section.id === "props"),
  };

  return (
    <div className="@container/assets flex size-full min-h-0 min-w-0 flex-col overflow-hidden px-3 py-2 sm:px-5 sm:py-3 2xl:px-7 2xl:py-4">
      {error && <div role="alert" className="flex items-center gap-2 text-xs text-destructive">
        {error}<Button size="sm" variant="outline" onClick={() => void load()}>{copy.retry}</Button>
      </div>}
      {focusedAssetId && !target && !isLoading && (
        <p role="status" className="py-1 text-xs text-muted-foreground">
          {locale === "en" ? "That asset is no longer available." : "该资产已不存在。"}
        </p>
      )}
      <Tabs
        className="min-h-0 min-w-0 flex-1 overflow-hidden"
        onValueChange={value => changeTab(value as AssetTab)}
        value={tab}
      >
        <header className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5">
          <TabsList className="max-w-full shrink-0 justify-start overflow-x-auto @max-[22rem]/assets:gap-0 @max-[22rem]/assets:px-0" variant="line">
            <AssetTabTrigger label={locale === "en" ? "Overview" : "总览"} value="overview" />
            <AssetTabTrigger
              count={drafts.character ? drafts.character.items.length : catalog.characters.length}
              label={copy.characterAssets}
              value="character"
            />
            <AssetTabTrigger
              count={drafts.location ? drafts.location.items.length : catalog.locations.length}
              label={copy.locationAssets}
              value="location"
            />
            <AssetTabTrigger
              count={drafts.prop ? drafts.prop.items.length : catalog.props.length}
              label={copy.propAssets}
              value="prop"
            />
            <AssetTabTrigger
              count={sourceAssets.length}
              label={copy.sourceAssets}
              value="source"
            />
          </TabsList>
          {tab === "overview" && (
            <AssetFilters groups={overview.groups} locale={locale} filter={filter} onFilter={setFilter}
              hasEpisode={Boolean(episodeId)} episodeLoaded={overview.episodeLoaded} />
          )}
          <div className="flex min-w-0 flex-wrap items-center gap-2 empty:hidden @min-[48rem]/assets:ml-auto">
            {onReturnShot && (
              <Button size="sm" variant="outline" onClick={onReturnShot}>
                <ArrowLeft />{locale === "en" ? "Back to shot" : "返回原镜头"}
              </Button>
            )}
            {(isDomainAssetTab(tab) || tab === "overview") &&
              extractEpisodeId &&
              !checkedEntities.length && (
                <>
                  {analysisModels.length > 0 && (
                    <ModelSelect
                      value={modelId}
                      models={analysisModels}
                      onChange={onModelChange}
                      disabled={organizing}
                      size="sm"
                      className="w-40"
                      placeholder={locale === "en" ? "Text model" : "文本模型"}
                    />
                  )}
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={organizing}
                    onClick={() => void extractFromEpisode()}
                  >
                    {organizing ? (
                      <LoaderCircle className="animate-spin" />
                    ) : (
                      <Sparkles />
                    )}
                    {organizing
                      ? locale === "en"
                        ? "Extracting"
                        : "提取中"
                      : analysisModels.length
                        ? locale === "en"
                          ? "Extract from script"
                          : "从本集提取"
                        : locale === "en"
                          ? "Configure AI extraction"
                          : "配置提取模型"}
                  </Button>
                </>
              )}
            {isDomainAssetTab(tab) ? (
              <>
                {checkedEntities.length ? (
                  <>
                    <BatchVisualDesignDialog
                      entities={checkedEntities}
                      locale={locale}
                      models={analysisModels}
                      onCompleted={refreshAll}
                      projectId={projectId}
                      trigger={
                        <Button size="sm" variant="outline">
                          <Sparkles className="size-4" />
                          {locale === "en"
                            ? "Fill missing visual designs"
                            : "补齐缺失视觉设定"}{" "}
                          ·{" "}
                          {
                            checkedEntities.filter(
                              (entity) =>
                                !isAssetVisualProfileComplete(
                                  entity.visualProfile,
                                ),
                            ).length
                          }
                        </Button>
                      }
                    />
                    <GenerateAssetDialog
                      key={tab}
                      preferredModel={imagePreference(tab)}
                      locale={locale}
                      models={imageModels}
                      onCompleted={refreshAll}
                      projectId={projectId}
                      targets={checkedEntities}
                      trigger={
                        <Button size="sm" variant="outline">
                          <ImagePlus className="size-4" />
                          {copy.generateSelected} · {checkedEntities.length}
                        </Button>
                      }
                    />
                  </>
                ) : null}
                <AssetEntityDialog
                  kind={tab}
                  locale={locale}
                  onCompleted={refreshAll}
                  projectId={projectId}
                  onCreated={id => openEntity(tab, id)}
                />
              </>
            ) : tab === "source" ? (
              <>
                <input
                  accept="image/*"
                  className="sr-only"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) void upload(file);
                  }}
                  ref={sourceInputRef}
                  type="file"
                />
                <Button
                  disabled={isUploading}
                  onClick={() => sourceInputRef.current?.click()}
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  {isUploading ? (
                    <LoaderCircle className="size-4 animate-spin" />
                  ) : (
                    <Upload className="size-4" />
                  )}
                  {copy.uploadSource}
                </Button>
                <ExtractAssetsDialog
                  assetIds={selectedSourceIds}
                  locale={locale}
                  models={analysisModels}
                  onCompleted={async () => {
                    setSelectedSourceIds([]);
                    await refreshAll();
                  }}
                  projectId={projectId}
                  trigger={
                    <Button disabled={!selectedSourceIds.length} size="sm">
                      <CheckSquare2 className="size-4" />
                      {copy.extractAssets} · {selectedSourceIds.length}
                    </Button>
                  }
                />
              </>
            ) : null}
          </div>
        </header>

        <TabsContent className="flex min-h-0 flex-1 flex-col overflow-hidden" value="overview">
          <AssetOverview
            fill={fill}
            overview={overview}
            locale={locale}
            filter={filter}
            onSelect={entity => openEntity(entity.kind, entity.id)}
          />
        </TabsContent>
        {(["character", "location", "prop"] as const).map((kind) => (
          <TabsContent
            className="mt-1 min-h-0 flex-1 overflow-hidden"
            key={kind}
            value={kind}
          >
            {drafts[kind] ? (
              <div className="flex h-full max-w-5xl flex-col">
                <p className="py-2 text-xs text-muted-foreground">
                  {locale === "en" ? "Story draft · Not yet adopted" : "原创草稿 · 尚未采用"}
                </p>
                <StorySectionText section={drafts[kind]} locale={locale} />
              </div>
            ) : (
            <DomainAssetView
              checkedEntityIds={checkedEntityIds}
              analysisModels={analysisModels}
              artStyle={snapshot.project.config.artStyle}
              deletingAssetId={deletingAssetId}
              entities={entities}
              imageModels={imageModels}
              imagePreference={imagePreference(kind)}
              isSelecting={isSelecting}
              isUploading={isUploading}
              locale={locale}
              onCheckedChange={setCheckedEntityIds}
              onRefresh={refreshAll}
              onDeleteCandidate={deleteCandidate}
              onSelectCandidate={selectCandidate}
                onSelectEntity={id => openEntity(kind, id)}
                detailOpen={Boolean(target)}
                onShowList={() => onSelectAsset()}
              onUpload={(file) =>
                selectedEntity && upload(file, selectedEntity)
              }
              projectId={projectId}
              selectedEntity={selectedEntity}
              selectedEntityId={selectedEntity?.id}
              tasks={snapshot.tasks}
              uploadInputRef={uploadInputRef}
            />
            )}
          </TabsContent>
        ))}

        <TabsContent
          className="mt-4 min-h-0 overflow-y-auto"
          value="source"
        >
          <SourceAssetGrid
            assets={sourceAssets}
            locale={locale}
            onSelectionChange={setSelectedSourceIds}
            selectedIds={selectedSourceIds}
          />
        </TabsContent>
      </Tabs>
    </div>
  );
}

function AssetTabTrigger({
  count,
  label,
  value,
}: {
  count?: number;
  label: string;
  value: AssetTab;
}) {
  return (
    <TabsTrigger value={value} className="shrink-0 max-sm:text-xs @max-[22rem]/assets:px-0.5">
      {label}
      {typeof count === "number" ? (
        <span className="hidden text-xs font-normal tabular-nums text-muted-foreground @min-[34rem]/assets:inline">{count}</span>
      ) : null}
    </TabsTrigger>
  );
}

function isDomainAssetTab(value: AssetTab): value is StudioAssetKind {
  return value === "character" || value === "location" || value === "prop";
}

function DomainAssetView({
  imagePreference,
  analysisModels,
  artStyle,
  checkedEntityIds,
  deletingAssetId,
  entities,
  detailOpen,
  onShowList,
  imageModels,
  isSelecting,
  isUploading,
  locale,
  onCheckedChange,
  onDeleteCandidate,
  onRefresh,
  onSelectCandidate,
  onSelectEntity,
  onUpload,
  projectId,
  selectedEntity,
  selectedEntityId,
  tasks,
  uploadInputRef,
}: {
  analysisModels: StudioModelOption[];
  artStyle: string;
  checkedEntityIds: string[];
  deletingAssetId: string;
  entities: StudioAssetEntity[];
  detailOpen: boolean;
  onShowList: () => void;
  imageModels: StudioModelOption[];
  imagePreference?: string | null;
  isSelecting: boolean;
  isUploading: boolean;
  locale: StudioLocale;
  onCheckedChange: (ids: string[]) => void;
  onDeleteCandidate: (candidate: StudioAssetCandidate) => Promise<boolean>;
  onRefresh: () => Promise<unknown> | void;
  onSelectCandidate: (candidate: StudioAssetCandidate) => void;
  onSelectEntity: (id: string) => void;
  onUpload: (file: File) => void;
  projectId: string;
  selectedEntity?: StudioAssetEntity;
  selectedEntityId?: string;
  tasks: MediaTask[];
  uploadInputRef: React.RefObject<HTMLInputElement | null>;
}) {
  const copy = getStudioCopy(locale);
  if (!entities.length) {
    return (
      <div className="flex items-center gap-3 py-5 text-muted-foreground">
        <PackageOpen className="size-5" />
        <p className="text-sm">{copy.noDomainAssets}</p>
      </div>
    );
  }
  const allChecked =
    entities.length > 0 && checkedEntityIds.length === entities.length;
  return (
    <div className="grid h-full min-h-0 grid-cols-1 gap-x-6 overflow-hidden @min-[37rem]/assets:grid-cols-[clamp(12rem,24%,19rem)_minmax(0,1fr)] @min-[90rem]/assets:gap-x-10">
      <aside className={cn("min-h-0 min-w-0 flex-col @min-[37rem]/assets:flex", detailOpen ? "hidden" : "flex")}>
        <label className="flex h-10 items-center gap-2 px-2 text-xs text-muted-foreground">
          <Checkbox
            aria-label={copy.selectedCount}
            checked={allChecked}
            onCheckedChange={(checked) =>
              onCheckedChange(
                checked ? entities.map((entity) => entity.id) : [],
              )
            }
          />
          {copy.selectedCount} · {checkedEntityIds.length}
        </label>
        <div className="min-h-0 flex-1 overflow-y-auto py-1.5">
          {entities.map((entity) => {
            const task = latestEntityTask(entity, tasks);
            const hasCandidate = entity.candidates.some(
              (candidate) => candidate.url,
            );
            const status =
              task &&
              ["queued", "running", "failed", "canceled"].includes(task.status)
                ? runtimeStatusToStageStatus(task.status)
                : hasCandidate
                  ? "completed"
                  : undefined;
            return (
              <div
                className={cn(
                  "flex items-center gap-2 rounded-md px-2 py-1",
                  entity.id === selectedEntityId ? "bg-accent text-primary" : "hover:bg-muted/60",
                )}
                key={entity.id}
              >
                <Checkbox
                  aria-label={entity.name}
                  checked={checkedEntityIds.includes(entity.id)}
                  onCheckedChange={(checked) =>
                    onCheckedChange(
                      checked
                        ? [...new Set([...checkedEntityIds, entity.id])]
                        : checkedEntityIds.filter((id) => id !== entity.id),
                    )
                  }
                />
                <button
                  className="min-w-0 flex-1 px-1 py-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                  aria-current={entity.id === selectedEntityId ? "true" : undefined}
                  onClick={() => onSelectEntity(entity.id)}
                  type="button"
                >
                  <span className="block truncate text-sm font-medium">
                    {entity.name}
                  </span>
                  <span className="mt-0.5 block truncate text-[11px] text-muted-foreground">
                    {isAssetVisualProfileComplete(entity.visualProfile)
                      ? copy.visualReady
                      : entity.visualProfile
                        ? locale === "en"
                          ? "Incomplete design"
                          : "设定待补齐"
                        : copy.notDesigned}
                    {" · "}
                    {entity.candidates.length} {copy.candidates}
                  </span>
                </button>
                {status ? (
                  <StatusIndicator compact locale={locale} status={status} />
                ) : null}
              </div>
            );
          })}
        </div>
      </aside>

      {selectedEntity ? (
        <section key={selectedEntity.id} className={cn("studio-enter @container/detail min-h-0 min-w-0 overflow-y-auto pt-1 pb-6 @min-[37rem]/assets:block", !detailOpen && "hidden")}>
          <header className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <Button size="sm" variant="ghost" className="@min-[37rem]/assets:hidden" onClick={onShowList}>
              <ArrowLeft />{locale === "en" ? "List" : "列表"}
            </Button>
            <h2 className="min-w-0 truncate text-base font-semibold @min-[40rem]/detail:text-lg">
              {selectedEntity.name}
            </h2>
            <div className="flex flex-wrap gap-2 @min-[40rem]/detail:ml-2">
              <input
                accept="image/*"
                className="sr-only"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) onUpload(file);
                }}
                ref={uploadInputRef}
                type="file"
              />
              <Button
                disabled={isUploading}
                onClick={() => uploadInputRef.current?.click()}
                size="sm"
                type="button"
                variant="outline"
              >
                {isUploading ? (
                  <LoaderCircle className="size-4 animate-spin" />
                ) : (
                  <ImagePlus className="size-4" />
                )}
                {copy.uploadImage}
              </Button>
              <GenerateAssetDialog
                key={selectedEntity.kind}
                preferredModel={imagePreference}
                locale={locale}
                models={imageModels}
                onCompleted={onRefresh}
                projectId={projectId}
                targets={[selectedEntity]}
                trigger={
                  <Button size="sm">
                    <Sparkles className="size-4" />
                    {copy.generateImage}
                  </Button>
                }
              />
            </div>
            {selectedEntity.description ? (
              <ExpandableDescription key={selectedEntity.id} text={selectedEntity.description} locale={locale} />
            ) : null}
          </header>
          <VisualProfilePanel
            artStyle={artStyle}
            entity={selectedEntity}
            locale={locale}
            models={analysisModels}
            onCompleted={onRefresh}
            projectId={projectId}
          />
          <div className="pt-6 @min-[50rem]/detail:pt-8">
            <div className="mb-3 flex items-center gap-2">
              <h3 className="text-sm font-semibold">{copy.candidates}</h3>
              <Badge variant="outline">
                {selectedEntity.candidates.length}
              </Badge>
            </div>
            <AssetCandidateGrid
              deletingAssetId={deletingAssetId}
              entity={selectedEntity}
              isSelecting={isSelecting}
              locale={locale}
              onDelete={onDeleteCandidate}
              onSelect={onSelectCandidate}
              tasks={tasks}
            />
          </div>
        </section>
      ) : null}
    </div>
  );
}

function SourceAssetGrid({
  assets,
  locale,
  onSelectionChange,
  selectedIds,
}: {
  assets: ProjectMediaAsset[];
  locale: StudioLocale;
  onSelectionChange: (ids: string[]) => void;
  selectedIds: string[];
}) {
  const copy = getStudioCopy(locale);
  if (!assets.length) {
    return (
      <div className="flex items-center gap-3 py-5 text-muted-foreground">
        <Boxes className="size-5" />
        <p className="text-sm">{copy.noSourceAssets}</p>
      </div>
    );
  }
  return (
    <div className={cn(assetThumbnailGrid, "border-y py-4")}>
      {assets.map((asset) => {
        const selected = selectedIds.includes(asset.id);
        return (
          <label
            className={cn(
              "relative cursor-pointer overflow-hidden rounded-lg border bg-card",
              selected && "border-primary ring-1 ring-primary/25",
            )}
            key={asset.id}
          >
            <Checkbox
              aria-label={copy.selectSources}
              checked={selected}
              className="absolute top-2 left-2 z-10 bg-background"
              onCheckedChange={(checked) =>
                onSelectionChange(
                  checked
                    ? [...new Set([...selectedIds, asset.id])]
                    : selectedIds.filter((id) => id !== asset.id),
                )
              }
            />
            <div className="aspect-video bg-muted/35">
              {asset.url ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  alt={copy.sourceAssets}
                  className="size-full object-contain"
                  src={asset.url}
                />
              ) : null}
            </div>
            <div className="flex h-10 items-center border-t px-2.5 text-xs text-muted-foreground">
              <StatusIndicator
                locale={locale}
                status={runtimeStatusToStageStatus(asset.taskStatus)}
              />
              {asset.url ? (
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <a
                        aria-label={copy.download}
                        className={cn(
                          buttonVariants({ size: "icon-sm", variant: "ghost" }),
                          "ml-auto",
                        )}
                        download
                        href={asset.url}
                        onClick={(event) => event.stopPropagation()}
                      />
                    }
                  >
                    <Download className="size-3.5" />
                  </TooltipTrigger>
                  <TooltipContent>{copy.download}</TooltipContent>
                </Tooltip>
              ) : null}
            </div>
          </label>
        );
      })}
    </div>
  );
}
