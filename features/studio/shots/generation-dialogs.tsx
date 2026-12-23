"use client";

import { formatAmount } from "@/lib/billing/display";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  Eye,
  Images,
  LoaderCircle,
  Video,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import type { StoryboardPromptPreview } from "@/lib/media/project-asset-tasks";

import {
  generateStudioPanelBatch,
  preflightStudioPanelBatch,
} from "../api";
import { ModelSelect } from "../components/model-select";
import { getStudioCopy } from "../i18n";
import { PromptText } from "../writing/script-editor";
import type {
  StudioLocale,
  StudioModelOption,
  StudioStoryboardPanel,
} from "../types";
import type { StudioMediaBudgetSummary } from "../api";
import { canPairFrames, videoInputMode, nextStoryboardPanel, type shotBatchState, type ShotMediaKind } from "./shot-view-model";
import { promptDraftKey, readPromptDraft } from "./shot-prompt-drafts";
import { ShotVideoOptions, useShotVideoOptions, type ShotDefaults } from "./shot-video-options";

type VideoMode = "reference" | "first-last";

const promptCopy = {
  "zh-CN": {
    finalPrompt: "最终提交提示词",
    verbatimVideoPrompt: "实际提交的视频提示词",
    compiling: "正在编译项目画风和资产参考",
    checkingVideo: "正在核对视频提示词、参考图与提交参数",
    previewFailed: "提示词预览载入失败",
    source: "来源",
    safety: "敏感描述替换",
    blocked: "生成前需要处理",
    skipCompleted: "跳过已有成功结果",
    ready: "可提交",
    skipped: "跳过",
    active: "进行中",
    incomplete: "缺少条件",
    generationPlan: "生成拆分",
    modelLimit: "模型单次上限",
    segment: "片段",
    generationRequests: "实际生成请求",
    quotaKnown: "本平台可用余额 / 本批预计冻结",
    quotaInsufficient: "余额不足，不能提交",
    quotaUnknown: "未配置计费价格，平台费用未知",
    batchBudget: "本批最高额度（可选）",
    projectBudget:
      "项目预算：上限 {limit} · 已用 {actual} · 冻结 {reserved} · 剩余 {remaining}",
    batchBudgetResult:
      " · 本批额度：已用 {actual} / 冻结 {reserved} / 剩余 {remaining}",
    preflightFailed: "批量预检失败，请重试后再提交",
  },
  en: {
    finalPrompt: "Final provider prompt",
    verbatimVideoPrompt: "Video prompts sent to the model",
    compiling: "Compiling project style and asset references",
    checkingVideo: "Checking video prompt, references, and request parameters",
    previewFailed: "Unable to load prompt preview",
    source: "Sources",
    safety: "Safety rewrites",
    blocked: "Resolve before generation",
    skipCompleted: "Skip completed results",
    ready: "Ready",
    skipped: "Skipped",
    active: "Active",
    incomplete: "Incomplete",
    generationPlan: "Generation split",
    modelLimit: "Model limit per request",
    segment: "Segment",
    generationRequests: "Generation requests",
    quotaKnown: "Available credits / estimated batch hold",
    quotaInsufficient: "Insufficient credits; submission blocked",
    quotaUnknown: "No billing price configured; platform charge is unknown",
    batchBudget: "Batch credit cap (optional)",
    projectBudget:
      "Project budget: cap {limit} · spent {actual} · held {reserved} · remaining {remaining}",
    batchBudgetResult:
      " · Batch credits: spent {actual} / held {reserved} / remaining {remaining}",
    preflightFailed: "Batch preflight failed. Retry before submitting.",
  },
} as const;

export function BatchGenerationDialog({
  defaultModelId,
  videoDefaults,
  draftOwner,
  allPanels,
  episodeId,
  kind,
  locale,
  models,
  onCompleted,
  panels,
  projectId,
  batchState,
  fillOnly,
  onOpenPanel,
  trigger,
}: {
  defaultModelId?: string;
  videoDefaults?: ShotDefaults;
  draftOwner?: string;
  allPanels: StudioStoryboardPanel[];
  episodeId: string;
  kind: ShotMediaKind;
  locale: StudioLocale;
  models: StudioModelOption[];
  onCompleted: () => Promise<unknown> | void;
  panels: StudioStoryboardPanel[];
  projectId: string;
  batchState: ReturnType<typeof shotBatchState>;
  fillOnly: boolean;
  onOpenPanel: (id: string) => void;
  trigger: React.ReactElement;
}) {
  const copy = getStudioCopy(locale);
  const promptText = promptCopy[locale];
  const [open, setOpen] = useState(false);
  const [choice, setModelId] = useState<string>();
  const modelId = choice ?? defaultModelId ?? models[0]?.id ?? "";
  const [mode, setMode] = useState<VideoMode>("reference");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [allowRepeat, setAllowRepeat] = useState(false);
  const skipCompleted = fillOnly || !allowRepeat;
  const [preflight, setPreflight] = useState<
    Record<string, StoryboardPromptPreview | null>
  >({});
  const [preflightIssues, setPreflightIssues] = useState<
    Record<string, Array<{ blocking: boolean; code: string; message: string }>>
  >({});
  const [preflightError, setPreflightError] = useState("");
  const [globalPreflightIssues, setGlobalPreflightIssues] = useState<
    Array<{ blocking: boolean; code: string; message: string }>
  >([]);
  const [quota, setQuota] = useState<{
    status: "sufficient" | "insufficient" | "unknown";
    availableCredits: string | null;
    estimatedCredits: string | null;
    providerBalance: "unavailable";
  } | null>(null);
  const [requestCount, setRequestCount] = useState(0);
  const [batchBudgetLimit, setBatchBudgetLimit] = useState("");
  const [projectBudget, setProjectBudget] =
    useState<StudioMediaBudgetSummary | null>(null);
  const [preflightLoading, setPreflightLoading] = useState(false);
  const [preflightAttempt, retryPreflight] = useState(0);
  const selectedModel = models.find((model) => model.id === modelId);
  const videoOptions = useShotVideoOptions(kind === "video" ? selectedModel : undefined, videoDefaults);
  const { ratio, resolution, duration } = videoOptions ?? {};
  const firstLastPanels = useMemo(
    () =>
      panels.filter(panel => canPairFrames(duration ? { ...panel, durationSeconds: parseInt(duration, 10) } : panel,
        nextStoryboardPanel(panel, allPanels), selectedModel)),
    [allPanels, panels, selectedModel, duration],
  );
  const eligibleTargets = useMemo(
    () =>
      kind === "video" && mode === "first-last" ? firstLastPanels : panels,
    [firstLastPanels, kind, mode, panels],
  );
  const { activePanelIds, withMedia: completedPanelIds, partial } = batchState;
  const { modeTargets, deferredCount } = useMemo(() => {
    const requests = eligibleTargets.filter(panel => !activePanelIds.has(panel.id) &&
      !(skipCompleted && completedPanelIds.has(panel.id)));
    const firstBatch = new Set(requests.slice(0, 50).map(panel => panel.id));
    return {
      modeTargets: eligibleTargets.filter(panel => firstBatch.has(panel.id) || activePanelIds.has(panel.id) ||
        (skipCompleted && completedPanelIds.has(panel.id))),
      deferredCount: Math.max(0, requests.length - 50),
    };
  }, [activePanelIds, completedPanelIds, eligibleTargets, skipCompleted]);
  const skippedPartial = modeTargets.filter(panel =>
    skipCompleted && !activePanelIds.has(panel.id) && partial.has(panel.id));
  const readyTargets = modeTargets.filter(
    (panel) =>
      !activePanelIds.has(panel.id) &&
      !(skipCompleted && completedPanelIds.has(panel.id)) &&
      preflight[panel.id] &&
      !(preflightIssues[panel.id] ?? preflight[panel.id]?.issues ?? []).some(
        (issue) => issue.blocking,
      ),
  );
  const skippedCount = modeTargets.filter(
    (panel) => skipCompleted && !activePanelIds.has(panel.id) && completedPanelIds.has(panel.id),
  ).length;
  const hasDrafts = open && modeTargets.some(panel =>
    readPromptDraft(promptDraftKey({ draftOwner, projectId, episodeId, kind }, panel.id, mode)));
  const activeCount = modeTargets.filter((panel) =>
    activePanelIds.has(panel.id),
  ).length;
  const preflightTargets = useMemo(
    () =>
      modeTargets.filter(
        (panel) =>
          !activePanelIds.has(panel.id) &&
          !(skipCompleted && completedPanelIds.has(panel.id)),
      ),
    [activePanelIds, completedPanelIds, modeTargets, skipCompleted],
  );
  const inputMode = videoInputMode(panels.filter(panel =>
    !activePanelIds.has(panel.id) && !(skipCompleted && completedPanelIds.has(panel.id))), selectedModel);
  const blockedCount = preflightLoading || preflightError || !selectedModel ? 0 : modeTargets.filter(
    (panel) =>
      !activePanelIds.has(panel.id) &&
      !(skipCompleted && completedPanelIds.has(panel.id)) &&
      (!preflight[panel.id] ||
        (preflightIssues[panel.id] ?? preflight[panel.id]?.issues ?? []).some(
          (issue) => issue.blocking,
        )),
  ).length;
  const plannedDuration = readyTargets.reduce(
    (total, panel) =>
      total +
      (preflight[panel.id]?.segments?.reduce(
        (subtotal, segment) => subtotal + segment.durationSeconds,
        0,
      ) ?? 0),
    0,
  );

  useEffect(() => {
    if (!firstLastPanels.length && mode === "first-last") {
      setMode("reference");
    } else if (firstLastPanels.length && selectedModel?.minReferenceImages === 2 && mode !== "first-last") {
      setMode("first-last");
    }
  }, [firstLastPanels.length, mode, selectedModel?.minReferenceImages]);

  useEffect(() => {
    if (!open) return;
    if (!preflightTargets.length) {
      setPreflight({});
      setPreflightIssues({});
      setQuota(null);
      setRequestCount(0);
      setPreflightLoading(false);
      setPreflightError("");
      setGlobalPreflightIssues([]);
      setProjectBudget(null);
      return;
    }
    const controller = new AbortController();
    setPreflightLoading(true);
    setPreflight({});
    setPreflightIssues({});
    setPreflightError("");
    setGlobalPreflightIssues([]);
    setQuota(null);
    setRequestCount(0);
    setProjectBudget(null);
    if (!selectedModel) {
      setPreflightLoading(false);
      return () => controller.abort();
    }
    void preflightStudioPanelBatch(
      projectId,
      episodeId,
      {
        channelId: selectedModel.channelId,
        model: selectedModel.modelId,
        ratio, resolution, duration,
        kind,
        mode,
        batchBudgetLimit: batchBudgetLimit.trim()
          ? batchBudgetLimit.trim()
          : null,
        items: preflightTargets.map((panel) => ({
          panelId: panel.id,
          mode: kind === "video" ? mode : undefined,
          lastFramePanelId:
            kind === "video" && mode === "first-last"
              ? nextStoryboardPanel(panel, allPanels)?.id
              : undefined,
        })),
      },
      controller.signal,
    )
      .then(({ preflight: result }) => {
        if (controller.signal.aborted) return;
        setPreflight(
          Object.fromEntries(
            result.items.map((item) => [item.panelId, item.preview]),
          ),
        );
        setPreflightIssues(
          Object.fromEntries(
            result.items.map((item) => [item.panelId, item.issues]),
          ),
        );
        setQuota(result.quota);
        setRequestCount(result.requestCount);
        setProjectBudget(result.projectBudget);
        const itemIssueKeys = new Set(
          result.items.flatMap((item) =>
            item.issues.map((issue) => issue.code),
          ),
        );
        setGlobalPreflightIssues(
          result.blockers.filter((issue) => !itemIssueKeys.has(issue.code)),
        );
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setPreflightError(promptText.preflightFailed);
      })
      .finally(() => {
        if (!controller.signal.aborted) setPreflightLoading(false);
      });
    return () => controller.abort();
  }, [
    allPanels,
    episodeId,
    kind,
    mode,
    modeTargets,
    preflightTargets,
    open,
    projectId,
    selectedModel,
    ratio, resolution, duration,
    batchBudgetLimit,
    preflightAttempt,
    promptText.preflightFailed,
    skipCompleted,
  ]);

  async function submit() {
    const model = models.find((item) => item.id === modelId);
    if (!model || !readyTargets.length) return;
    setIsSubmitting(true);
    try {
      const result = await generateStudioPanelBatch(projectId, episodeId, {
        batchBudgetLimit: batchBudgetLimit.trim()
          ? batchBudgetLimit.trim()
          : null,
        channelId: model.channelId,
        model: model.modelId,
        ratio, resolution, duration,
        kind,
        mode,
        items: readyTargets.map((panel) => ({
          previewConfigurationHash:
            preflight[panel.id]?.configurationHash,
          previewRequestHash:
            preflight[panel.id]?.requestHash,
          panelId: panel.id,
          mode: kind === "video" ? mode : undefined,
          lastFramePanelId:
            kind === "video" && mode === "first-last"
              ? nextStoryboardPanel(panel, allPanels)?.id
              : undefined,
        })),
      });
      if (result.summary?.failedToSubmit) {
        toast.warning(
          copy.batchSubmissionPartial
            .replace("{submitted}", String(result.count))
            .replace("{failed}", String(result.summary.failedToSubmit))
            .replace(
              "{message}",
              result.failures?.[0]?.message ?? copy.actionFailed,
            ),
        );
      } else {
        toast.success(
          copy.batchGenerated.replace("{count}", String(result.count)) +
            (result.budget?.configured
              ? promptText.batchBudgetResult
                  .replace("{actual}", formatAmount(result.budget.actual))
                  .replace("{reserved}", formatAmount(result.budget.reserved))
                  .replace("{remaining}", formatAmount(result.budget.remaining ?? "0"))
              : ""),
        );
      }
      setOpen(false);
      await onCompleted();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : copy.actionFailed);
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <Dialog
      onOpenChange={(next) => {
        if (isSubmitting) return;
        if (next) setAllowRepeat(false);
        setOpen(next);
      }}
      open={open}
    >
      <DialogTrigger render={trigger} />
      <DialogContent className="max-h-[90dvh] overflow-y-auto rounded-lg sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {fillOnly
              ? kind === "image"
                ? locale === "en" ? "Generate missing frames" : "补齐缺少的首帧"
                : locale === "en" ? "Generate missing videos" : "补齐缺少的视频"
              : kind === "image" ? copy.generateSelectedImages : copy.generateSelectedVideos}
          </DialogTitle>
          <DialogDescription>
            {locale === "en" ? "Shots in scope" : "本次范围"} · {panels.length}
            {eligibleTargets.length < panels.length && (locale === "en"
                ? ` · ${panels.length - eligibleTargets.length} ineligible for paired frames`
                : ` · ${panels.length - eligibleTargets.length} 镜不符合首尾帧条件`)}
            {deferredCount > 0 && (locale === "en" ? ` · ${deferredCount} left for the next batch` : ` · ${deferredCount} 镜留到下一批`)}
          </DialogDescription>
          {hasDrafts && <p role="status" className="text-xs text-status-warning">
            {locale === "en" ? "Some prompts have unsaved drafts. This batch uses saved prompts." : "所选镜头有未保存草稿，本批只使用已保存的提示词。"}
          </p>}
        </DialogHeader>
        <div className="grid gap-3">
          <details className="group/options rounded-md border" open={!selectedModel || undefined}>
            <summary className="flex min-h-9 cursor-pointer list-none items-center gap-2 px-3 text-xs [&::-webkit-details-marker]:hidden">
              <span className="shrink-0 font-medium">{locale === "en" ? "Settings" : "生成设置"}</span>
              <span className="min-w-0 flex-1 truncate text-muted-foreground" title={selectedModel?.name}>
                {[selectedModel?.name, resolution, ratio, duration && `${duration}s`].filter(Boolean).join(" · ")}
              </span>
              <ChevronDown className="size-4 shrink-0 group-open/options:rotate-180" />
            </summary>
            <div className="grid gap-3 border-t p-3">
              <label className="grid gap-1.5 text-sm font-medium">
                {kind === "image" ? copy.imageModel : copy.videoModel}
                <ModelSelect
                  disabled={isSubmitting}
                  models={models}
                  onChange={setModelId}
                  placeholder={kind === "image" ? copy.imageModel : copy.videoModel}
                  value={modelId}
                />
              </label>
              {!models.length ? (
                <p className="text-xs leading-5 text-destructive">
                  {kind === "image" ? copy.noImageModels : copy.noVideoModels}
                </p>
              ) : null}
              {kind === "video" ? (
                <>
                  {videoOptions && <ShotVideoOptions options={videoOptions} locale={locale} disabled={isSubmitting} />}
                  <ModeControl
                    canUseFirstLast={firstLastPanels.length > 0}
                    requiresPair={selectedModel?.minReferenceImages === 2}
                    referenceLabel={inputMode === "mixed" ? locale === "en" ? "Text / frame" : "文字 / 首帧"
                      : inputMode === "reference" ? copy.referenceMode
                      : locale === "en" ? "Text to video" : "文生视频"}
                    locale={locale}
                    mode={mode}
                    onChange={setMode}
                  />
                </>
              ) : null}
              {!fillOnly && <label className="flex items-center gap-2 text-sm font-medium">
                <Checkbox checked={skipCompleted} onCheckedChange={value => setAllowRepeat(!value)} />
                {promptText.skipCompleted}
              </label>}
              <label className="grid gap-1.5 text-xs font-medium">
                {promptText.batchBudget}
                <Input disabled={isSubmitting} inputMode="decimal" min="0" type="number"
                  value={batchBudgetLimit} onChange={(event) => setBatchBudgetLimit(event.target.value)} />
              </label>
            </div>
          </details>
          {skippedPartial.length > 0 && <div className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
            {locale === "en" ? "Some clips already exist. Open these shots" : "已有部分片段，可打开镜头"}
            {skippedPartial.map(panel => <Button key={panel.id} variant="outline" size="sm"
              onClick={() => { setOpen(false); onOpenPanel(panel.id); }}>
              {copy.panel} {String(panel.panelIndex + 1).padStart(2, "0")}
            </Button>)}
          </div>}
          {preflightLoading ? <div role="status" className="flex items-center gap-2 border-y py-3 text-xs text-muted-foreground">
            <LoaderCircle className="size-3.5 animate-spin" />{locale === "en" ? "Checking availability and cost…" : "正在计算可提交镜头和费用…"}
          </div> : <div className="flex flex-wrap gap-x-4 gap-y-1 border-y py-2 text-xs">
            <BatchCount label={promptText.ready} value={readyTargets.length} />
            {skippedCount > 0 && <BatchCount label={promptText.skipped} value={skippedCount} />}
            {activeCount > 0 && <BatchCount label={promptText.active} value={activeCount} />}
            {blockedCount > 0 && <BatchCount label={promptText.incomplete} value={blockedCount} />}
          </div>}
          {blockedCount ? (
            <div className="max-h-36 overflow-y-auto border-b pb-3">
              {modeTargets.flatMap((panel) =>
                (preflightIssues[panel.id] ?? preflight[panel.id]?.issues ?? [])
                  .filter((issue) => issue.blocking)
                  .map((issue) => (
                    <button
                      type="button" className="block py-1 text-left text-xs text-destructive hover:underline"
                      onClick={() => { setOpen(false); onOpenPanel(panel.id); }}
                      key={`${panel.id}-${issue.code}`}
                    >
                      {copy.panel}{" "}
                      {String(panel.panelIndex + 1).padStart(2, "0")} ·{" "}
                      {issue.message}
                    </button>
                  )),
              )}
            </div>
          ) : null}
          {preflightError ? (
            <div className="flex items-center justify-between gap-2 text-xs text-destructive" role="alert">
              {preflightError}<Button size="sm" variant="outline" onClick={() => retryPreflight(attempt => attempt + 1)}>{copy.retry}</Button>
            </div>
          ) : null}
          {globalPreflightIssues.map((issue) => (
            <p
              className="text-xs text-destructive"
              key={issue.code}
              role="alert"
            >
              {issue.message}
            </p>
          ))}
          {quota ? (
            <div
              className={
                quota.status === "insufficient"
                  ? "space-y-1 border-b pb-3 text-xs text-destructive"
                  : "space-y-1 border-b pb-3 text-xs text-muted-foreground"
              }
              role={quota.status === "insufficient" ? "alert" : undefined}
            >
              {quota.status !== "sufficient" && <p>{quota.status === "insufficient" ? promptText.quotaInsufficient : promptText.quotaUnknown}</p>}
              {quota.availableCredits !== null &&
              quota.estimatedCredits !== null ? (
                <p>
                  {promptText.quotaKnown}: {formatAmount(quota.availableCredits)} /{" "}
                  {formatAmount(quota.estimatedCredits)}
                </p>
              ) : null}
            </div>
          ) : null}
          {projectBudget?.configured ? (
            <p className="text-xs leading-5 text-muted-foreground">
              {promptText.projectBudget
                .replace("{limit}", formatAmount(projectBudget.limit))
                .replace("{actual}", formatAmount(projectBudget.actual))
                .replace("{reserved}", formatAmount(projectBudget.reserved))
                .replace("{remaining}", formatAmount(projectBudget.remaining ?? "0"))}
            </p>
          ) : null}
          <p className="flex items-center justify-between border-y py-2 text-xs">
            <span className="text-muted-foreground">
              {promptText.generationRequests}
            </span>
            <span className="font-mono font-medium">
              {requestCount}
              {kind === "video" ? ` · ${plannedDuration}s` : ""}
            </span>
          </p>
        </div>
        <DialogFooter className="rounded-b-lg">
          <Button
            disabled={isSubmitting}
            onClick={() => {
              setOpen(false);
            }}
            type="button"
            variant="outline"
          >
            {copy.cancel}
          </Button>
          <Button
            disabled={
              isSubmitting ||
              preflightLoading ||
              Boolean(preflightError) ||
              globalPreflightIssues.some((issue) => issue.blocking) ||
              quota?.status === "insufficient" ||
              !selectedModel ||
              !readyTargets.length
            }
            onClick={() => void submit()}
            type="button"
          >
            {isSubmitting ? (
              <LoaderCircle className="size-4 animate-spin" />
            ) : kind === "image" ? (
              <Images className="size-4" />
            ) : (
              <Video className="size-4" />
            )}
            {locale === "en" ? "Generate" : "生成"}{readyTargets.length > 0 && ` · ${readyTargets.length}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function PromptPreview({
  error,
  kind,
  loading,
  locale,
  preview,
}: {
  error: string;
  kind: ShotMediaKind;
  loading: boolean;
  locale: StudioLocale;
  preview: StoryboardPromptPreview | null;
}) {
  const text = promptCopy[locale];
  return (
    <details className="group/preview min-w-0 border-b pb-2">
      <summary className="flex min-h-8 cursor-pointer list-none items-center gap-2 rounded-sm text-[13px] font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring">
        <Eye className="size-4" />
        {kind === "video" ? text.verbatimVideoPrompt : text.finalPrompt}
        {loading && <LoaderCircle className="size-3.5 animate-spin" />}
        <ChevronDown className="ml-auto size-4 transition-transform group-open/preview:rotate-180 motion-reduce:transition-none" />
      </summary>
      {loading ? (
        <p className="mt-3 text-xs text-muted-foreground">
          {kind === "video" ? text.checkingVideo : text.compiling}
        </p>
      ) : error ? (
        <p className="mt-3 text-xs text-destructive">{error}</p>
      ) : preview ? (
        <div className="mt-3 space-y-3">
          <div className="flex flex-wrap gap-1.5">
            {preview.sources.map((source) => (
              <Badge
                className="max-w-full"
                key={source.key}
                title={source.value}
                variant="outline"
              >
                <span className="max-w-48 truncate">
                  {source.label} · {source.value}
                </span>
              </Badge>
            ))}
          </div>
          {preview.issues.length ? (
            <div className="space-y-1 border-y py-2">
              {preview.issues.map((issue) => (
                <p
                  className={
                    issue.blocking
                      ? "flex gap-2 text-xs text-destructive"
                      : "flex gap-2 text-xs text-muted-foreground"
                  }
                  key={issue.code}
                >
                  <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                  {issue.message}
                </p>
              ))}
            </div>
          ) : (
            <p className="flex items-center gap-2 text-xs text-status-success">
              <CheckCircle2 className="size-3.5" />
              {text.ready}
            </p>
          )}
          <pre className="max-h-64 max-w-full overflow-y-auto overflow-x-hidden whitespace-pre-wrap wrap-anywhere rounded-md border bg-sidebar p-3 font-sans text-xs leading-5">
            <PromptText value={preview.segments && preview.segments.length > 1
              ? preview.segments
                  .map(
                    (segment) =>
                      `${text.segment} ${segment.index + 1} · ${segment.durationSeconds}s\n${segment.prompt}`,
                  )
                  .join("\n\n")
              : preview.finalPrompt} />
          </pre>
          {preview.parameters && (
            <pre className="whitespace-pre-wrap break-anywhere rounded border p-3 text-xs break-anywhere">
              {JSON.stringify(preview.parameters, null, 2)}
            </pre>
          )}
          {preview.capabilities && (
            <dl className="grid gap-3 rounded border bg-muted/20 p-3 text-xs sm:grid-cols-2">
              <div>
                <dt className="text-muted-foreground">
                  {locale === "en" ? "Native audio" : "原生声音"}
                </dt>
                <dd>
                  {preview.capabilities.nativeAudio === "supported"
                    ? locale === "en"
                      ? "Supported"
                      : "支持"
                    : preview.capabilities.nativeAudio === "unsupported"
                      ? locale === "en"
                        ? "Unsupported"
                        : "不支持"
                      : locale === "en"
                        ? "Not verified"
                        : "能力尚未确认"}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">
                  {locale === "en" ? "Audio control" : "声音控制方式"}
                </dt>
                <dd>
                  {preview.capabilities.audioControl === "native_parameter"
                    ? locale === "en"
                      ? "Native audio parameter"
                      : "原生音频参数"
                    : locale === "en"
                      ? "Prompt requirement; inspect output"
                      : "提示词要求，需检查实际输出"}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">
                  {locale === "en" ? "Reference audio" : "参考音频"}
                </dt>
                <dd>
                  {preview.capabilities.referenceAudio
                    ? `${preview.capabilities.maxReferenceAudios} ${locale === "en" ? "maximum" : "个以内"}`
                    : locale === "en"
                      ? "Not supported by this adapter"
                      : "当前渠道未接线支持"}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">
                  {locale === "en"
                    ? "Speech, voice, lip sync and rendered subtitles"
                    : "台词、音色、口型与模型内字幕"}
                </dt>
                <dd>
                  {locale === "en"
                    ? "Prompt requirements; exact results are not guaranteed"
                    : "提示词约束，不能保证精确结果"}
                </dd>
              </div>
            </dl>
          )}
          {preview.safetyRewrites.length ? (
            <div className="text-xs">
              <p className="font-medium">{text.safety}</p>
              {preview.safetyRewrites.map((rewrite, index) => (
                <p
                  className="mt-1 text-muted-foreground"
                  key={`${rewrite.category}-${index}`}
                >
                  {rewrite.original} → {rewrite.replacement}
                </p>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </details>
  );
}

function BatchCount({ label, value }: { label: string; value: number }) {
  return (
    <div>
      <span className="block font-mono text-base font-semibold">{value}</span>
      <span className="text-muted-foreground">{label}</span>
    </div>
  );
}

export function ModeControl({
  canUseFirstLast,
  requiresPair,
  referenceLabel,
  locale,
  mode,
  onChange,
}: {
  canUseFirstLast: boolean;
  requiresPair?: boolean;
  referenceLabel?: string;
  locale: StudioLocale;
  mode: VideoMode;
  onChange: (mode: VideoMode) => void;
}) {
  const copy = getStudioCopy(locale);
  return (
    <fieldset className="grid gap-1.5">
      <legend className={referenceLabel ? "sr-only" : "text-sm font-medium"}>{copy.mediaMode}</legend>
      <div className="inline-flex w-fit rounded-md border p-0.5">
        <Button
          aria-pressed={mode === "reference"}
          disabled={requiresPair}
          onClick={() => onChange("reference")}
          size="sm"
          type="button"
          variant={mode === "reference" ? "secondary" : "ghost"}
        >
          {referenceLabel ?? copy.referenceMode}
        </Button>
        <Button
          aria-pressed={mode === "first-last"}
          disabled={!canUseFirstLast}
          onClick={() => onChange("first-last")}
          size="sm"
          type="button"
          variant={mode === "first-last" ? "secondary" : "ghost"}
        >
          {copy.firstLastMode}
        </Button>
      </div>
    </fieldset>
  );
}
