"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  Clock3,
  ImagePlus,
  LoaderCircle,
  RotateCcw,
  Save,
  Sparkles,
} from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { VideoPromptOptions } from "@/lib/media/video-prompt-options";
import { mentionToken, shotPromptMentions, type VideoPromptMention } from "@/lib/media/video-prompt-mentions";
import { resolveProjectModel } from "@/lib/model-catalog/choices";
import type { StoryboardBatchPreflightResult } from "@/lib/media/storyboard-batch-preflight";
import {
  designStudioPanelPrompt,
  generateStudioPanelImage,
  generateStudioPanelVideo,
  preflightStudioPanelBatch,
} from "../api";
import { ExpandableDescription } from "../components/expandable-description";
import { ModelSelect } from "../components/model-select";
import { PromptTextarea } from "../writing/script-editor";
import { ShotGenerationAction } from "./shot-generation-action";
import { ShotVideoOptions, useShotVideoOptions, type ShotDefaults } from "./shot-video-options";
import { ShotLayout, type ShotPanes } from "./shot-layout";
import { getStudioCopy } from "../i18n";
import {
  isCurrentPromptDraft,
  promptDraftKey,
  readPromptDraft,
  selectedPromptRange,
  writePromptDraft,
  type PromptDraft,
} from "./shot-prompt-drafts";
import type {
  StudioLocale,
  StudioModelOption,
  StudioStoryboardPanel,
} from "../types";
import { ModeControl, PromptPreview } from "./generation-dialogs";
import {
  ShotPromptDesignDialog,
  type PromptDesignVideoMode,
  type PromptDesignSession,
} from "./shot-prompt-design-dialog";
import { readPromptStyle, rememberPrompts, savePromptStyle } from "./shot-prompt-history";
import { PromptEditTools, PromptReferences, VideoPromptStyle, promptToolText } from "./shot-video-prompt-tools";
import { canPairFrames, videoInputMode, nextStoryboardPanel, type ShotMediaKind } from "./shot-view-model";

type GenerationProps = ShotPanes & {
  assetRevision?: string;
  videoDefaults?: ShotDefaults;
  draftOwner?: string;
  projectId: string;
  episodeId: string;
  kind: ShotMediaKind;
  locale: StudioLocale;
  panel: StudioStoryboardPanel;
  panels: StudioStoryboardPanel[];
  models: StudioModelOption[];
  analysisModels: StudioModelOption[];
  analysisPreference?: string | null;
  active: boolean;
  modelId: string;
  onModelChange: (id: string) => void;
  onChooseImage: (panelId: string) => void;
  onEditStoryboard?: () => void;
  onConfigure?: () => void;
  onSave: (input: {
    details: NonNullable<StudioStoryboardPanel["imagePromptDesign"]> | null;
    mode: PromptDesignVideoMode;
    prompt: string;
  }) => Promise<void>;
  onCompleted: () => Promise<unknown>;
};

export function ShotGenerator(props: GenerationProps) {
  const { kind, panel, panels, models, modelId } = props;
  const [mode, setMode] = useState<PromptDesignVideoMode>(() =>
    kind === "video" &&
    readPromptDraft(promptDraftKey(props, panel.id, "first-last")) &&
    !readPromptDraft(promptDraftKey(props, panel.id, "reference"))
      ? "first-last"
      : "reference",
  );
  const model = models.find((item) => item.id === modelId);
  const videoOptions = useShotVideoOptions(kind === "video" ? model : undefined, props.videoDefaults);
  const next = nextStoryboardPanel(panel, panels);
  const canUseFirstLast = kind === "video" && canPairFrames(videoOptions?.duration ? { ...panel, durationSeconds: parseInt(videoOptions.duration, 10) } : panel, next, model);
  const effectiveMode =
    canUseFirstLast && (mode === "first-last" || model?.minReferenceImages === 2) ? "first-last" : "reference";
  return (
    <PromptEditor
      {...props}
      key={promptDraftKey(props, panel.id, effectiveMode)}
      model={model}
      videoOptions={videoOptions}
      mode={effectiveMode}
      linkedPanel={next}
      canUseFirstLast={canUseFirstLast}
      onModeChange={setMode}
    />
  );
}

function PromptEditor({
  assetRevision,
  draftOwner,
  projectId,
  episodeId,
  panel,
  kind,
  locale,
  active,
  mode,
  model,
  videoOptions,
  linkedPanel,
  canUseFirstLast,
  onModeChange,
  models,
  onModelChange,
  previewOpen,
  monitor,
  context,
  analysisModels,
  analysisPreference,
  onSave,
  onChooseImage,
  onEditStoryboard,
  onCompleted,
  onConfigure,
}: GenerationProps & {
  model?: StudioModelOption;
  videoOptions?: ReturnType<typeof useShotVideoOptions>;
  mode: PromptDesignVideoMode;
  linkedPanel?: StudioStoryboardPanel;
  canUseFirstLast: boolean;
  onModeChange: (mode: PromptDesignVideoMode) => void;
}) {
  const copy = getStudioCopy(locale);
  const en = locale === "en";
  const isVideo = kind === "video";
  const lastPanel = mode === "first-last" ? linkedPanel : undefined;
  const storedPrompt = isVideo
    ? (mode === "first-last" ? panel.firstLastFramePrompt : panel.videoPrompt)
    : panel.imagePrompt;
  const saved =
    storedPrompt || (isVideo ? panel.videoPrompt : "") ||
    panel.description ||
    "";
  const cacheKey = promptDraftKey(
    { draftOwner, projectId, episodeId, kind },
    panel.id,
    mode,
  );
  const [draft, setDraft] = useState(() => readPromptDraft(cacheKey));
  const [style, setStyle] = useState(() => readPromptStyle(draftOwner));
  const [selection, setSelection] = useState<VideoPromptOptions["selection"]>();
  const [session, setSession] = useState<PromptDesignSession>();
  const tools = promptToolText[locale];
  const value = draft?.value ?? saved;
  const dirty = value !== saved;
  const conflict = dirty && draft?.original !== saved;
  const prompt = value.trim();
  const [busy, setBusy] = useState<"save" | "generate" | "design" | null>(null);
  const [error, setError] = useState("");
  const [saveError, setSaveError] = useState("");
  const [revision, setRevision] = useState(0);
  const [review, setReview] = useState<{
    key: string;
    data?: StoryboardBatchPreflightResult;
    error?: string;
  }>();
  const promptInput = useRef<HTMLTextAreaElement>(null);
  const promptRequest = useRef<AbortController | null>(null);
  useEffect(() => () => promptRequest.current?.abort(), []);
  const channelId = model?.channelId;
  const modelId = model?.modelId;
  const { ratio, resolution, duration } = videoOptions ?? {};
  const panelId = panel.id;
  const lastFramePanelId = lastPanel?.id;
  const key = JSON.stringify([
    projectId,
    episodeId,
    panelId,
    panel.updatedAt,
    panel.imageAssetId,
    assetRevision,
    lastFramePanelId,
    lastPanel?.imageAssetId,
    kind,
    mode,
    channelId,
    modelId,
    ratio, resolution, duration,
    prompt,
    active,
    revision,
  ]);
  const current = review?.key === key ? review : undefined;
  const plan = current?.data;
  const preview = plan?.items[0]?.preview;
  const checking = Boolean(model && prompt && !active && !current);
  const voiceReferences = preview?.voiceReferences;
  const mentions = useMemo(() => isVideo ? shotPromptMentions(panel, voiceReferences) : [],
    [isVideo, panel, voiceReferences]);
  const designModel = resolveProjectModel(analysisModels, analysisPreference);

  function changeDraft(next?: PromptDraft) {
    setSelection(undefined);
    setDraft(next);
    writePromptDraft(cacheKey, next);
    setError("");
    setSaveError("");
  }

  function changePrompt(next: string) {
    changeDraft(next === saved ? undefined : { original: draft?.original ?? saved, value: next });
  }

  function insertMention(mention: VideoPromptMention) {
    const field = promptInput.current;
    if (!field) return;
    const { selectionStart, selectionEnd } = field;
    const start = selectionStart === selectionEnd && value[selectionStart - 1] === (mention.kind === "voice" ? "#" : "@")
      ? selectionStart - 1 : selectionStart;
    const token = (/[A-Za-z0-9_.]/u.test(value.charAt(start - 1)) ? " " : "") + mentionToken(mention);
    const next = value.slice(0, start) + token + value.slice(selectionEnd);
    if (next.length > field.maxLength) {
      toast.info(en ? "The prompt has reached its length limit." : "提示词已达长度上限。");
      return;
    }
    changePrompt(next);
    requestAnimationFrame(() => {
      field.focus({ preventScroll: true });
      field.setSelectionRange(start + token.length, start + token.length);
    });
  }

  function designOptions(operation: VideoPromptOptions["operation"]): VideoPromptOptions {
    return {
      operation, style: isVideo ? style : "auto",
      selection: operation === "refine" ? selection : undefined,
      target: isVideo && model ? {
        channelId: model.channelId, model: model.modelId, resolution,
        durationSeconds: duration ? parseInt(duration, 10) : undefined,
      } : undefined,
    };
  }

  function openDesign(operation: VideoPromptOptions["operation"]) {
    if (operation === "refine" && !selection) {
      toast.info(tools.select);
      return;
    }
    setSession({
      source: value,
      revision: panel.updatedAt,
      options: designOptions(operation),
    });
  }

  async function saveVersion(input: Parameters<GenerationProps["onSave"]>[0], source: "manual" | "ai") {
    await onSave(input);
    if (draftOwner && !rememberPrompts(cacheKey, [
      { source: "original", value: saved },
      ...(dirty && source === "ai" ? [{ source: "draft" as const, value }] : []),
      { source, value: input.prompt },
    ])) toast.warning(tools.storageError);
    if (isCurrentPromptDraft(cacheKey, draft)) changeDraft();
  }

  async function generatePrompt() {
    if (busy || conflict) return;
    if (!designModel) { openDesign("redesign"); return; }
    const controller = new AbortController();
    promptRequest.current = controller;
    setBusy("design");
    setSaveError("");
    let generated: string | undefined;
    try {
      const { design } = await designStudioPanelPrompt(projectId, episodeId, panel.id, {
        channelId: designModel.channelId, model: designModel.modelId, kind, mode,
        currentPrompt: value, videoOptions: designOptions("redesign"), locale: en ? "en" : "zh",
      }, controller.signal);
      if (controller.signal.aborted) return;
      const { prompt, ...details } = design;
      generated = prompt;
      await saveVersion({ prompt, mode, details }, "ai");
      toast.success(copy.saved);
    } catch (cause) {
      if (controller.signal.aborted) return;
      const recovered = generated && rememberPrompts(cacheKey, [{ source: "ai", value: generated }]);
      setSaveError([cause instanceof Error ? cause.message : copy.actionFailed, recovered &&
        (en ? "The generated text is available in History." : "可在历史版本中恢复生成的提示词。")].filter(Boolean).join(" "));
    } finally {
      promptRequest.current = null;
      setBusy(null);
    }
  }

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  useEffect(() => {
    if (!prompt || !modelId || !channelId || active) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const result = await preflightStudioPanelBatch(
          projectId,
          episodeId,
          {
            channelId,
            model: modelId,
            ratio, resolution, duration,
            kind,
            mode,
            items: [{ panelId, prompt, mode, lastFramePanelId }],
          },
          controller.signal,
        );
        if (!controller.signal.aborted)
          setReview({ key, data: result.preflight });
      } catch (cause) {
        if (!controller.signal.aborted)
          setReview({
            key,
            error: cause instanceof Error ? cause.message : copy.loadFailed,
          });
      }
    }, 300);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [
    key,
    prompt,
    kind,
    mode,
    channelId,
    modelId,
    ratio, resolution, duration,
    projectId,
    episodeId,
    panelId,
    lastFramePanelId,
    active,
    copy.loadFailed,
  ]);

  const blocker = active
    ? en
      ? "This shot is already in the queue."
      : "当前镜头正在生成。"
    : !model
      ? models.length
        ? en ? "Select a model to continue." : "原模型不可用，请重新选择。"
        : onConfigure
        ? en
          ? "No model available"
          : "暂无可用模型"
        : isVideo
          ? copy.noVideoModels
          : copy.noImageModels
      : !prompt
        ? en
          ? "Enter a prompt."
          : "请填写提示词。"
        : plan?.blockers[0]?.message;
  const disabled = Boolean(
    busy ||
    conflict ||
    current?.error ||
    blocker ||
    !preview?.configurationHash ||
    !preview.requestHash,
  );

  async function submit(action: "save" | "generate") {
    if (busy || conflict || !prompt || (action === "generate" && disabled))
      return;
    setBusy(action);
    setError("");
    setSaveError("");
    try {
      if (action === "save") {
        // A manual edit or a restored text version has no matching AI analysis.
        await saveVersion({
          prompt: value, mode, details: null,
        }, "manual");
        toast.success(copy.saved);
        return;
      }
      if (!model || !preview) return;
      const input = {
        channelId: model.channelId,
        model: model.modelId,
        prompt,
        previewConfigurationHash: preview.configurationHash,
        previewRequestHash: preview.requestHash,
      };
      if (isVideo)
        await generateStudioPanelVideo(projectId, episodeId, panelId, {
          ...input,
          ratio, resolution, duration,
          mode,
          lastFramePanelId,
        });
      else await generateStudioPanelImage(projectId, episodeId, panelId, input);
      toast.success(copy.taskSubmitted);
      await onCompleted();
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : copy.actionFailed;
      if (action === "save") setSaveError(message);
      else setError(message);
    } finally {
      setBusy(null);
    }
  }

  const label = isVideo ? copy.videoPrompt : copy.imagePrompt;
  const inputMode = videoInputMode([panel], model) === "reference"
    ? copy.referenceMode
    : en ? "Text to video" : "文生视频";
  const issue = plan?.blockers[0]?.code;
  const needsPair = issue === "first_last_required" || (issue === "invalid_video_frames" && model?.minReferenceImages === 2);
  const needsFrame = isVideo && (issue === "missing_reference_frame" ||
    ((needsPair || (issue === "invalid_video_frames" && model?.requiresReference)) && !panel.imageAssetId));
  const showFramePicker = isVideo && model && model.maxReferenceImages !== 0 &&
    !needsFrame && (panel.imageAssetId || !model.requiresReference);
  const motion = [panel.shotType, panel.cameraMove].filter(Boolean).join(" · ");

  return (
    <ShotLayout
      previewOpen={previewOpen}
      monitor={monitor}
      context={context}
      settings={
        <section className="grid min-w-0 gap-3 @min-[75rem]:gap-4" aria-label={copy.mediaMode}>
          <div className="grid min-w-0 gap-2">
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold">{isVideo ? copy.videoModel : copy.imageModel}</h3>
              {isVideo && (
                <fieldset disabled={Boolean(busy)} className="min-w-0">
                  <ModeControl
                    canUseFirstLast={canUseFirstLast}
                    requiresPair={model?.minReferenceImages === 2}
                    locale={locale}
                    mode={mode}
                    referenceLabel={inputMode}
                    onChange={onModeChange}
                  />
                </fieldset>
              )}
            </div>
            <ModelSelect
              models={models}
              value={model?.id ?? ""}
              disabled={Boolean(busy)}
              onChange={id => { setError(""); onModelChange(id); }}
              showChannelInTrigger
              className="h-9 @min-[46rem]:h-10"
              placeholder={isVideo ? copy.videoModel : copy.imageModel}
            />
            {videoOptions && <ShotVideoOptions options={videoOptions} locale={locale} disabled={Boolean(busy)} />}
          </div>
          {showFramePicker && (
            <div className={cn("flex min-w-0 flex-wrap items-center gap-2", panel.imageAssetId && "min-h-12")}>
              {preview?.references?.map((reference, index) => (
                <figure key={reference.assetId ?? index} className="flex items-center gap-2 text-xs text-muted-foreground">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={reference.url} className="h-12 w-16 rounded-md border bg-muted object-contain" alt="" />
                  <figcaption>{reference.role === "reference_image" ? copy.shotReferenceImages
                    : reference.role === "last_frame" ? copy.shotLastFrame : copy.shotFirstFrame}</figcaption>
                </figure>
              ))}
              <Button type="button" size="sm" variant="outline" className="h-8" onClick={() => onChooseImage(panel.id)} disabled={Boolean(busy)}>
                <ImagePlus />
                {panel.imageAssetId ? copy.changeShotFrame : copy.chooseShotFrame}
              </Button>
              {panel.imageAssetId && preview?.referenceCount === 0 && (
                <span className="text-xs text-muted-foreground">
                  {en ? "Model ignores stills" : "此模型仅用文字"}
                </span>
              )}
            </div>
          )}
          {!isVideo && !!preview?.references?.length && (
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              {copy.shotReferenceImages} · {preview.references.length}
              {preview.references.map((image, index) => (
                // eslint-disable-next-line @next/next/no-img-element
                <img key={image.assetId ?? index} src={image.url} className="h-10 w-14 rounded border object-contain"
                  alt={(en ? "Reference " : "参考图 ") + (index + 1)} />
              ))}
            </div>
          )}
        </section>
      }
      action={
        <ShotGenerationAction
          locale={locale}
          kind={kind}
          model={model}
          plan={plan}
          busy={Boolean(busy)}
          active={active}
          disabled={disabled}
          dirty={dirty}
          checking={checking}
          error={error || current?.error}
          blocker={blocker}
          onConfigure={onConfigure}
          onChooseFrame={needsFrame ? () => onChooseImage(panel.id) : undefined}
          onChooseLastFrame={needsPair && panel.imageAssetId && linkedPanel && !linkedPanel.imageAssetId
            ? () => onChooseImage(linkedPanel.id) : undefined}
          onUsePair={needsPair && canUseFirstLast ? () => onModeChange("first-last") : undefined}
          onEditStoryboard={onEditStoryboard}
          onRecheck={() => {
            setError("");
            setRevision(v => v + 1);
          }}
          onGenerate={() => void submit("generate")}
        />
      }
    >
      <section aria-label={label} data-shot-editor className="grid min-w-0 gap-2 @min-[46rem]:gap-2.5 @min-[75rem]:gap-3 @min-[110rem]:gap-4">
        <header className="flex min-h-7 min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
          <h2 className="min-w-0 text-base font-semibold tabular-nums wrap-anywhere @min-[110rem]:text-lg">
            {copy.panel} {String(panel.panelIndex + 1).padStart(2, "0")}{panel.locationName && " · " + panel.locationName}
          </h2>
          {motion && <span className="min-w-0 flex-1 basis-20 truncate text-sm text-muted-foreground" title={motion}>{motion}</span>}
          {panel.durationSeconds ? (
            <span className="ml-auto inline-flex items-center gap-1.5 text-sm tabular-nums text-muted-foreground">
              <Clock3 className="size-3.5" />{panel.durationSeconds}s
            </span>
          ) : null}
        </header>
        {panel.description && (
          <ExpandableDescription
            compact
            locale={locale}
            text={panel.description}
            className="max-w-none whitespace-pre-wrap @min-[110rem]:text-[15px] @min-[110rem]:leading-7"
          />
        )}
        <div className="mt-1 flex min-w-0 flex-wrap items-center gap-1 @min-[75rem]:mt-2">
          <label htmlFor="shot-prompt" className="mr-auto text-sm font-semibold">
            {label}
          </label>
          {isVideo && <Button type="button" size="sm" variant="outline"
            disabled={Boolean(busy) || conflict || !analysisModels.length}
            onClick={() => void generatePrompt()}
            title={designModel ? (en ? `${designModel.name} · charged by text usage` : `${designModel.name} · 按文本模型用量计费`)
              : en ? "Choose a text model for prompt generation" : "选择生成提示词的文本模型"}>
            {busy === "design" ? <LoaderCircle className="animate-spin" /> : <Sparkles />}
            {busy === "design" ? en ? "Writing…" : "正在写提示词…" : storedPrompt?.trim()
              ? en ? "Regenerate" : "重新生成" : en ? "Generate prompt" : "生成提示词"}
          </Button>}
          {dirty && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={Boolean(busy)}
              onClick={() => changeDraft()}
            >
              <RotateCcw />
              {en ? "Revert" : "还原"}
            </Button>
          )}
          {dirty ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void submit("save")}
              disabled={!prompt || conflict || Boolean(busy)}
            >
              {busy === "save" ? (
                <LoaderCircle className="animate-spin" />
              ) : (
                <Save />
              )}
              {copy.save}
            </Button>
          ) : null}
          {isVideo && (
            <VideoPromptStyle locale={locale} style={style} disabled={Boolean(busy)}
              onChange={next => {
                setStyle(next);
                if (!savePromptStyle(draftOwner, next)) toast.warning(tools.styleError);
              }} />
          )}
        </div>
        {saveError && <p role="alert" className="text-xs text-destructive wrap-anywhere">{saveError}</p>}
        <PromptTextarea
          id="shot-prompt"
          inputRef={promptInput}
          mentions={mentions}
          value={value}
          disabled={Boolean(busy)}
          placeholder={label}
          maxLength={12_000}
          onSelect={event => {
            const { selectionStart, selectionEnd } = event.currentTarget;
            setSelection(selectedPromptRange(value, selectionStart, selectionEnd));
          }}
          typography="px-3 py-2 text-sm leading-6 @min-[46rem]:px-4 @min-[46rem]:py-3 @min-[75rem]:py-4 @min-[75rem]:text-[15px] @min-[75rem]:leading-7 @min-[110rem]:px-5 @min-[110rem]:text-base @min-[110rem]:leading-8"
          className={cn(
            "field-sizing-content max-h-[14.625rem] min-h-36 resize-y @min-[46rem]:max-h-[52dvh] @min-[46rem]:min-h-[clamp(10rem,19dvh,16rem)]",
            showFramePicker && panel.imageAssetId && "@max-[46rem]:max-h-[clamp(10rem,100dvh_-_42rem,14.625rem)]",
          )}
          onChange={event => changePrompt(event.target.value)}
        />
        <PromptEditTools locale={locale} disabled={Boolean(busy) || conflict}
          historyKey={cacheKey} prompt={value} dirty={dirty} hasSelection={!!selection}
          referenceTools={isVideo && <PromptReferences locale={locale} mentions={mentions} disabled={Boolean(busy)} onInsert={insertMention} />}
          onOpen={openDesign} onRestore={next => {
            if (dirty && !rememberPrompts(cacheKey, [{ source: "draft", value }])) {
              toast.error(tools.storageError);
              return false;
            }
            changeDraft(next === saved ? undefined : { original: saved, value: next });
            return true;
          }} />
        {session && <ShotPromptDesignDialog
          analysisModels={analysisModels} analysisPreference={analysisPreference}
          episodeId={episodeId} kind={kind} locale={locale} mode={mode}
          session={session} onClose={() => setSession(undefined)}
          onSave={input => saveVersion(input, "ai")}
          panel={panel} projectId={projectId}
        />}
        {dirty && (
          <p className="text-xs text-muted-foreground" role="status">
            {conflict
              ? en
                ? "Saved text changed. Copy your draft before reverting."
                : "原提示词已被修改，请先复制草稿，再还原查看最新内容。"
              : en
                ? "Unsaved draft. A trial uses this text once."
                : "草稿未保存，试拍只使用本次修改。"}
          </p>
        )}
        {dirty &&
          ((!isVideo && panel.imageAssetId) ||
            panel.videoAssetId ||
            panel.lipSyncAssetId ||
            panel.videoSegments.length > 0) && (
            <p className="text-xs text-status-warning">
              {en
                ? "Saving changes clears affected media selections. You can reselect them from history."
                : "保存后需重新选用受影响的素材，可从素材历史中恢复。"}
            </p>
          )}
        {model && prompt && !active && (
          <PromptPreview
            error={current?.error ?? ""}
            kind={kind}
            loading={checking}
            locale={locale}
            preview={preview ?? null}
          />
        )}
      </section>
    </ShotLayout>
  );
}
