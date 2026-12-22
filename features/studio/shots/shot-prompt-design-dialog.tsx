"use client";

import { LoaderCircle, Save, Sparkles } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { resolveProjectModel } from "@/lib/model-catalog/choices";
import type { VideoPromptOptions } from "@/lib/media/video-prompt-options";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PromptText, PromptTextarea } from "../writing/script-editor";
import { promptToolText } from "./shot-video-prompt-tools";
import type { StoryboardPromptDesignDetails } from "@/lib/novel/domain-types";

import { designStudioPanelPrompt, reviewStudioPanelVideo } from "../api";
import type { VideoVisualReviewResult } from "@/lib/media/visual-review-contract";
import { ModelSelect } from "../components/model-select";
import { useStudioConfirmation } from "../components/use-studio-confirmation";
import type {
  StudioLocale,
  StudioModelOption,
  StudioStoryboardPanel,
} from "../types";
import type { ShotMediaKind } from "./shot-view-model";
import { PromptList, ShotSpatialAudit, ShotVideoDiagnosis } from "./shot-analysis-results";

export type PromptDesignVideoMode = "reference" | "first-last";
export type VideoDesignSession = {
  source: string;
  revision: string;
  options: VideoPromptOptions;
};

const text = {
  "zh-CN": {
    imageTitle: "关键帧提示词设计",
    videoTitle: "视频提示词设计",
    analysisModel: "AI 设计模型",
    designImage: "AI 设计关键帧",
    designVideo: "AI 设计视频",
    designing: "正在设计",
    promptTab: "生成提示词",
    notesTab: "设计重点",
    safeguardsTab: "连续性",
    imagePrompt: "镜头关键帧提示词",
    videoPrompt: "镜头视频提示词",
    save: "保存设计",
    saved: "提示词设计已保存",
    loaded: "AI 设计稿已载入",
    emptyNotes: "尚未生成设计重点",
    emptySafeguards: "尚未生成连续性约束",
    noModels: "没有可用的分析模型",
    cancel: "取消",
    actionFailed: "操作失败",
    current: "当前提示词",
    candidate: "候选稿",
    request: "调整要求（可选）",
    requestHint: "例如，保留同一机位，突出人物视线变化",
    changeWarning: "此镜头已经更新。请复制需要保留的内容，关闭后用最新镜头重新设计。",
    mediaWarning: "保存后需重新选用受影响的素材，可从素材历史中恢复。",
    adopt: "采用并保存",
    replace: "生成新候选稿将替换当前候选稿。原稿在采用前保持不变。",
  },
  en: {
    imageTitle: "Keyframe prompt design",
    videoTitle: "Video prompt design",
    analysisModel: "AI design model",
    designImage: "Design keyframe",
    designVideo: "Design video",
    designing: "Designing",
    promptTab: "Generation prompt",
    notesTab: "Design decisions",
    safeguardsTab: "Continuity",
    imagePrompt: "Shot keyframe prompt",
    videoPrompt: "Shot video prompt",
    save: "Save design",
    saved: "Prompt design saved",
    loaded: "AI design loaded",
    emptyNotes: "No design decisions generated yet",
    emptySafeguards: "No continuity safeguards generated yet",
    noModels: "No analysis model is available",
    cancel: "Cancel",
    actionFailed: "Action failed",
    current: "Current prompt",
    candidate: "Candidate",
    request: "Direction (optional)",
    requestHint: "For example, keep the camera fixed and emphasize the actor’s gaze.",
    changeWarning: "The shot changed. Copy your edits and reopen the latest shot before continuing.",
    mediaWarning: "After saving, reselect affected media from the media history.",
    adopt: "Apply and save",
    replace: "A new candidate will replace this one. Your original stays unchanged until you apply it.",
  },
} as const;

export function ShotPromptDesignDialog({
  analysisModels,
  analysisPreference,
  episodeId,
  kind,
  locale,
  mode,
  onSave,
  panel,
  projectId,
  trigger,
  videoSession,
  onClose,
}: {
  analysisModels: StudioModelOption[];
  analysisPreference?: string | null;
  episodeId: string;
  kind: ShotMediaKind;
  locale: StudioLocale;
  mode: PromptDesignVideoMode;
  onSave: (input: {
    details: StoryboardPromptDesignDetails | null;
    mode: PromptDesignVideoMode;
    prompt: string;
  }) => Promise<unknown> | void;
  panel: StudioStoryboardPanel;
  projectId: string;
  trigger?: React.ReactElement;
  videoSession?: VideoDesignSession;
  onClose?: () => void;
}) {
  const copy = text[locale];
  const tools = promptToolText[locale];
  const options = videoSession?.options;
  const stale = Boolean(videoSession && videoSession.revision !== panel.updatedAt);
  const action = options && tools[options.operation];
  const { confirm, confirmationDialog } = useStudioConfirmation(locale);
  const [open, setOpen] = useState(Boolean(videoSession));
  const [modelChoice, setModelId] = useState("");
  const modelId = resolveProjectModel(analysisModels, modelChoice || analysisPreference)?.id ?? "";
  const [prompt, setPrompt] = useState(videoSession?.source ?? "");
  const [instruction, setInstruction] = useState("");
  const [hasCandidate, setHasCandidate] = useState(false);
  const [isDesigning, setIsDesigning] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isReviewing, setIsReviewing] = useState(false);
  const [review, setReview] = useState<VideoVisualReviewResult | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [tab, setTab] = useState("prompt");
  const pendingRequest = useRef<AbortController | null>(null);
  useEffect(() => () => pendingRequest.current?.abort(), []);
  const storedPrompt =
    kind === "image"
      ? panel.imagePrompt
      : mode === "first-last"
        ? panel.firstLastFramePrompt
        : panel.videoPrompt;
  const storedDetails =
    kind === "image"
      ? panel.imagePromptDesign
      : mode === "first-last"
        ? panel.firstLastFramePromptDesign
        : panel.videoPromptDesign;
  const [details, setDetails] = useState<StoryboardPromptDesignDetails | null>(
    videoSession?.source === storedPrompt ? storedDetails ?? null : null,
  );
  const initialDraft = useRef(JSON.stringify({ prompt, details }));

  function close() {
    setOpen(false);
    onClose?.();
  }

  async function handleOpenChange(nextOpen: boolean) {
    if (isSaving) return;
    if (!nextOpen && (isDesigning || isReviewing)) {
      if (!await confirm({
        title: locale === "en" ? "Leave the task running in background?" : "让任务继续在后台运行？",
        description: locale === "en" ? "Closing stops waiting here, not the submitted model task or its charges. Unsaved edits are discarded. Check the task center for results." : "关闭只停止此处等待，不取消已提交的模型任务或费用；未保存修改将丢弃。结果请在任务中心查看。",
        confirmLabel: locale === "en" ? "Close and check later" : "关闭，稍后查看",
      })) return;
      pendingRequest.current?.abort(); close(); return;
    }
    if (!nextOpen && (hasCandidate || instruction.trim() || initialDraft.current !== JSON.stringify({ prompt, details })) && !await confirm({
      title: locale === "en" ? "Discard unsaved design?" : "放弃未保存的设计？",
      description: locale === "en" ? "Your prompt edits have not been saved. Diagnostic results remain in workflow history." : "提示词修改尚未保存。诊断结果仍保存在执行历史中。",
      confirmLabel: locale === "en" ? "Discard changes" : "放弃修改",
    })) return;
    if (nextOpen) {
      const nextPrompt = storedPrompt ?? panel.description ?? "";
      setPrompt(nextPrompt);
      setDetails(storedDetails ?? null);
      setHasCandidate(false);
      initialDraft.current = JSON.stringify({ prompt: nextPrompt, details: storedDetails ?? null });
      setFailure(null);
      setTab("prompt");
    }
    if (nextOpen) setOpen(true);
    else close();
  }

  async function design() {
    if (stale || busy) return;
    if ((videoSession || prompt.trim()) && !await confirm({
      title: action ?? (locale === "en" ? "Redesign the existing prompt?" : "重新设计已有提示词？"),
      description: [
        hasCandidate && copy.replace,
        locale === "en" ? "This uses the text model’s tokens or credits. Review and save the result to apply it." : "将消耗文本模型的 Token 或额度，核对并保存后才会生效。",
      ].filter(Boolean).join("\n"),
      confirmLabel: action ? (locale === "en" ? "Generate candidate" : "生成候选稿") : locale === "en" ? "Redesign prompt" : "确认并重新设计",
    })) return;
    const model = analysisModels.find((item) => item.id === modelId);
    if (!model) return;
    setIsDesigning(true);
    setFailure(null);
    const controller = new AbortController(); pendingRequest.current = controller;
    try {
      const result = await designStudioPanelPrompt(
        projectId,
        episodeId,
        panel.id,
        {
          channelId: model.channelId,
          model: model.modelId,
          kind,
          mode,
          currentPrompt: videoSession ? videoSession.source : prompt.trim() || undefined,
          videoOptions: options ? { ...options, instruction: instruction.trim() || undefined } : undefined,
          locale: locale === "en" ? "en" : "zh",
        },
        controller.signal,
      );
      if (controller.signal.aborted) return;
      setPrompt(result.design.prompt);
      setHasCandidate(true);
      setTab("prompt");
      setDetails({
        designNotes: result.design.designNotes,
        continuitySafeguards: result.design.continuitySafeguards,
        ...(result.design.spatialAudit ? { spatialAudit: result.design.spatialAudit } : {}),
      });
      if (!videoSession) toast.success(copy.loaded);
    } catch (error) {
      if (controller.signal.aborted) return;
      const message = error instanceof Error ? error.message : copy.actionFailed;
      setFailure(message);
      toast.error(message);
    } finally {
      setIsDesigning(false);
    }
  }

  async function diagnoseVideo() {
    const model = analysisModels.find((item) => item.id === modelId);
    if (!model || !panel.videoAssetId || !await confirm({
      title: locale === "en" ? "Diagnose the adopted video?" : "诊断当前采用的视频？",
      description: locale === "en" ? "This sends sampled frames to the effective vision Agent and uses tokens/credits. It does not generate video or audio, or replace any media." : "将抽取静帧并发送给实际视觉 Agent，消耗 Token/额度。不会生成视频、配音或替换素材。",
      confirmLabel: locale === "en" ? "Run frame diagnosis" : "确认抽帧诊断",
    })) return;
    setIsReviewing(true); setFailure(null); setTab("diagnosis");
    const controller = new AbortController(); pendingRequest.current = controller;
    try {
      setReview(await reviewStudioPanelVideo(projectId, episodeId, panel.id, {
        channelId: model.channelId, model: model.modelId, locale: locale === "en" ? "en" : "zh",
      }, controller.signal));
    } catch (error) {
      if (controller.signal.aborted) return;
      const message = error instanceof Error ? error.message : copy.actionFailed;
      setFailure(message); toast.error(message);
    } finally { setIsReviewing(false); }
  }

  async function save() {
    if (!prompt.trim() || stale || busy) return;
    setIsSaving(true);
    try {
      await onSave({ details, mode, prompt: options?.operation === "refine" ? prompt : prompt.trim() });
      toast.success(copy.saved);
      close();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : copy.actionFailed);
    } finally {
      setIsSaving(false);
    }
  }

  const busy = isDesigning || isSaving || isReviewing;
  return (
    <Dialog onOpenChange={(value) => void handleOpenChange(value)} open={open}>
      {trigger && <DialogTrigger render={trigger} />}
      <DialogContent className="h-[calc(100dvh-1rem)] max-h-216 min-w-0 grid-cols-[minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)_auto] gap-0 overflow-hidden rounded-lg p-0 sm:h-[min(92dvh,54rem)] sm:max-w-5xl">
        <DialogHeader className="border-b px-4 py-3 pr-10 sm:px-5 sm:pr-12">
          <DialogTitle>
            {options ? tools[options.style] + " · " + action : kind === "image" ? copy.imageTitle : copy.videoTitle}
          </DialogTitle>
          <DialogDescription className="line-clamp-2 wrap-anywhere">
            {String(panel.panelIndex + 1).padStart(2, "0")} ·{" "}
            {panel.shotType ?? "-"}
            {options && (options.target?.durationSeconds ?? panel.durationSeconds) ? " · " + (options.target?.durationSeconds ?? panel.durationSeconds) + "s" : ""}
            {options?.target && " · " + options.target.model}
            {panel.description ? ` · ${panel.description}` : ""}
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 min-w-0 overflow-y-auto overscroll-contain px-4 py-3 sm:px-5">
          <div className="grid min-w-0 gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
            <div className="grid min-w-0 gap-1.5 text-sm font-medium">
              {copy.analysisModel}
              <ModelSelect
                disabled={busy}
                models={analysisModels}
                onChange={setModelId}
                placeholder={copy.analysisModel}
                value={modelId}
              />
              {!modelId ? (
                <span className="text-xs font-normal text-destructive">
                  {!analysisModels.length ? copy.noModels : locale === "en"
                    ? "The selected model is unavailable. Choose another." : "原分析模型不可用，请重新选择。"}
                </span>
              ) : null}
            </div>
            <Button
              disabled={busy || !modelId || stale}
              onClick={() => void design()}
              type="button"
              variant={videoSession && !hasCandidate ? "default" : "outline"}
            >
              {isDesigning ? (
                <LoaderCircle className="size-4 animate-spin" />
              ) : (
                <Sparkles className="size-4" />
              )}
              {isDesigning
                ? copy.designing
                : action ?? (prompt.trim()
                  ? (locale === "en" ? "Redesign (optional)" : "重新设计（可选）")
                  : kind === "image"
                  ? copy.designImage
                  : copy.designVideo)}
            </Button>
            {videoSession && (
              <label className="grid min-w-0 gap-1.5 text-xs text-muted-foreground sm:col-span-2">
                {copy.request}
                <Textarea className="max-h-28 min-h-14 resize-y text-foreground" placeholder={copy.requestHint}
                  value={instruction} maxLength={600} disabled={busy} rows={2}
                  onChange={event => setInstruction(event.target.value)} />
              </label>
            )}
            {kind === "video" && panel.imageAssetId && (
              <p className="text-xs leading-5 text-muted-foreground sm:col-span-2">
                {locale === "en" ? "Frame inspection requires a vision-capable Agent. Global Agent overrides take priority." : "读取关键帧需要支持图片的模型，优先使用 Agent 管理中指定的模型。"}
              </p>
            )}
          </div>
          {stale && <p role="alert" className="mt-3 text-sm text-destructive">{copy.changeWarning}</p>}
          {failure ? <p className="mt-3 wrap-break-word text-sm text-destructive" role="alert">{failure}</p> : null}

          <Tabs
            className="min-w-0 gap-0 pt-2"
            onValueChange={setTab}
            value={tab}
          >
            <TabsList
              className="sticky top-0 z-10 w-full justify-start overflow-x-auto border-b bg-background pt-2 max-sm:gap-0 max-sm:px-0"
              variant="line"
            >
              <TabsTrigger className="flex-none px-1 text-xs sm:px-3 sm:text-sm" value="prompt">
                {copy.promptTab}
              </TabsTrigger>
              {kind === "video" ? <>
                <TabsTrigger className="flex-none px-1 text-xs sm:px-3 sm:text-sm" value="spatial">{locale === "en" ? "Space" : "空间审计"}</TabsTrigger>
                <TabsTrigger className="flex-none px-1 text-xs sm:px-3 sm:text-sm" value="diagnosis">{locale === "en" ? "Diagnosis" : "成片诊断"}</TabsTrigger>
              </> : null}
              <TabsTrigger className="flex-none px-1 text-xs sm:px-3 sm:text-sm" value="notes">
                {copy.notesTab}
              </TabsTrigger>
              <TabsTrigger className="flex-none px-1 text-xs sm:px-3 sm:text-sm" value="continuity">
                {copy.safeguardsTab}
              </TabsTrigger>
            </TabsList>

            <TabsContent className="py-4" value="prompt">
              <div className={videoSession && hasCandidate ? "grid min-w-0 gap-4 md:grid-cols-2" : "min-w-0"}>
                {videoSession && (
                  <section className="grid min-w-0 content-start gap-1.5">
                    <h4 className="text-sm font-medium">{copy.current}</h4>
                    <div className="max-h-[32dvh] min-h-24 overflow-y-auto rounded-md border bg-muted/30 px-3 py-2 text-sm leading-6 whitespace-pre-wrap wrap-anywhere md:max-h-[44dvh]">
                      {videoSession.options.selection ? (
                        <SelectedPrompt value={videoSession.source} selection={videoSession.options.selection} />
                      ) : <PromptText value={videoSession.source} />}
                    </div>
                  </section>
                )}
                {(!videoSession || hasCandidate) && (
                  <label className="grid min-w-0 content-start gap-1.5 text-sm font-medium">
                    {videoSession ? copy.candidate : kind === "image" ? copy.imagePrompt : copy.videoPrompt}
                    <PromptTextarea
                      className="h-[38dvh] min-h-44 resize-none overflow-y-auto field-sizing-fixed md:h-[44dvh]"
                      disabled={busy}
                      maxLength={12_000}
                      onChange={(event) => setPrompt(event.target.value)}
                      value={prompt}
                    />
                  </label>
                )}
              </div>
              {videoSession && hasCandidate && mode === "reference" &&
                (panel.videoAssetId || panel.lipSyncAssetId || panel.videoSegments.length > 0) &&
                <p className="mt-2 text-xs text-status-warning">{copy.mediaWarning}</p>}
            </TabsContent>

            <TabsContent className="py-4" value="notes">
              <PromptList
                empty={copy.emptyNotes}
                values={details?.designNotes ?? []}
              />
            </TabsContent>

            <TabsContent className="py-4" value="continuity">
              <PromptList
                empty={copy.emptySafeguards}
                values={details?.continuitySafeguards ?? []}
              />
            </TabsContent>
            <TabsContent className="space-y-3 py-4" value="spatial">
              <ShotSpatialAudit audit={details?.spatialAudit} locale={locale} />
            </TabsContent>
            <TabsContent className="space-y-4 py-4" value="diagnosis">
              <Button disabled={busy || !modelId || !panel.videoAssetId || stale} onClick={() => void diagnoseVideo()} type="button" variant="outline">
                {isReviewing ? <LoaderCircle className="size-4 animate-spin" /> : <Sparkles className="size-4" />}
                {locale === "en" ? "Diagnose adopted video" : "抽帧诊断已采用视频"}
              </Button>
              {!panel.videoAssetId && <p className="text-xs text-muted-foreground">{locale === "en" ? "Adopt a video to enable diagnosis." : "先采用视频后可诊断。"}</p>}
              <ShotVideoDiagnosis review={review} pending={isReviewing} locale={locale} busy={busy} promptLength={prompt.length}
                currentVideoAssetId={panel.videoAssetId} onAppend={(suggestion) => {
                  setPrompt((value) => `${value}\n\n${locale === "en" ? "Local repair direction (preserve dialogue and outcomes): " : "局部修复方向（保留原台词和剧情结果）："}${suggestion}`);
                  setHasCandidate(true);
                  setTab("prompt");
                }} />
            </TabsContent>
          </Tabs>
        </div>

        <DialogFooter className="m-0 flex-row flex-wrap justify-end rounded-none border-t bg-background px-4 py-3">
          <Button
            disabled={isSaving}
            onClick={() => void handleOpenChange(false)}
            type="button"
            variant="outline"
          >
            {copy.cancel}
          </Button>
          <Button
            disabled={busy || !prompt.trim() || stale || (!!videoSession && !hasCandidate)}
            onClick={() => void save()}
            type="button"
          >
            {isSaving ? (
              <LoaderCircle className="size-4 animate-spin" />
            ) : (
              <Save className="size-4" />
            )}
            {videoSession ? copy.adopt : copy.save}
          </Button>
        </DialogFooter>
      </DialogContent>
      {confirmationDialog}
    </Dialog>
  );
}

function SelectedPrompt({ value, selection }: {
  value: string;
  selection: NonNullable<VideoPromptOptions["selection"]>;
}) {
  const { start, end } = selection;
  return <>
    {value.slice(0, start)}
    <mark className="rounded bg-primary/15 text-foreground">{value.slice(start, end)}</mark>
    {value.slice(end)}
  </>;
}
