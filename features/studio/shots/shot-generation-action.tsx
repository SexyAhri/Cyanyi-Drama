"use client";

import { formatAmount } from "@/lib/billing/display";
import { AlertCircle, Clapperboard, ImagePlus, Images, LoaderCircle, RotateCcw, Settings2, Sparkles, Video } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { StoryboardBatchPreflightResult } from "@/lib/media/storyboard-batch-preflight";
import { cn } from "@/lib/utils";
import { getStudioCopy } from "../i18n";
import type { StudioLocale, StudioModelOption } from "../types";
import type { ShotMediaKind } from "./shot-view-model";

type ActionProps = {
  locale: StudioLocale;
  kind: ShotMediaKind;
  model?: StudioModelOption;
  plan?: StoryboardBatchPreflightResult;
  checking: boolean;
  active: boolean;
  busy: boolean;
  disabled: boolean;
  dirty: boolean;
  error?: string;
  blocker?: string;
  onConfigure?: () => void;
  onChooseFrame?: () => void;
  onChooseLastFrame?: () => void;
  onEditStoryboard?: () => void;
  onUsePair?: () => void;
  onRecheck: () => void;
  onGenerate: () => void;
};

export function ShotGenerationAction({
  locale, kind, model, plan, checking, active, busy, disabled, dirty,
  error, blocker, onConfigure, onChooseFrame, onChooseLastFrame, onEditStoryboard, onUsePair, onRecheck, onGenerate,
}: ActionProps) {
  const copy = getStudioCopy(locale);
  const en = locale === "en";
  const video = kind === "video";
  const preview = plan?.items[0]?.preview;
  const settings = preview?.parameters;
  const durations = settings?.durations;
  const limit = video && (preview?.maxDurationSeconds ?? model?.maxDurationSeconds);
  const options = preview?.capabilities?.durationOptions;
  const spec = [
    settings?.ratio,
    settings?.resolution,
    Array.isArray(durations) && durations.join(" + "),
    options?.length && options.length <= 6
      ? copy.shotModelDurations.replace("{seconds}", options.join(" / "))
      : limit && copy.shotModelLimit.replace("{seconds}", String(limit)),
  ].filter(Boolean).join(" · ");
  const budget = plan?.quota.estimatedCredits;
  const issue = plan?.blockers[0];
  const needsPair = issue?.code === "first_last_required" ||
    (issue?.code === "invalid_video_frames" && model?.minReferenceImages === 2);
  function frameMessage() {
    if (issue?.code === "missing_reference_frame") return copy.shotRequiresFrame;
    if (!needsPair) return;
    if (onUsePair) return copy.shotPairReady;
    if (onChooseLastFrame) return en ? "The next shot’s first frame will end this shot." : "将使用下一镜的首帧作为尾帧。";
    return copy.shotNeedsFramePair;
  }

  function recoveryAction() {
    if (active || checking) return;
    if (!model && onConfigure)
      return { run: onConfigure, label: en ? "Configure models" : "配置模型", icon: Settings2 };
    if (error)
      return { run: onRecheck, label: copy.shotRecheck, icon: RotateCcw };
    if (onChooseFrame)
      return { run: onChooseFrame, label: copy.chooseShotFrame, icon: ImagePlus };
    if (onChooseLastFrame)
      return { run: onChooseLastFrame, label: en ? "Choose last frame" : "选尾帧", icon: ImagePlus };
    if (onUsePair)
      return { run: onUsePair, label: copy.shotUsePair, icon: Images };
    if (needsPair && onEditStoryboard)
      return { run: onEditStoryboard, label: en ? "Edit shots" : "分镜设计", icon: Clapperboard };
    if (issue && !frameIssue)
      return { run: onRecheck, label: copy.shotRecheck, icon: RotateCcw };
  }

  const frameIssue = frameMessage();
  const message = error || frameIssue || blocker;
  const recovery = recoveryAction();
  const generateLabel = dirty
    ? video ? en ? "Try video" : "试拍视频" : en ? "Try image" : "试生成图片"
    : video ? copy.generateVideo : copy.generateImage;
  const Icon = recovery?.icon ?? (video ? Video : Sparkles);

  return (
    <div data-shot-action className="@container/action">
      <div className="grid min-w-0 items-center gap-x-4 gap-y-2 text-xs leading-5 @min-[22rem]/action:grid-cols-[minmax(0,1fr)_auto] @min-[32rem]/action:text-[13px]">
        <div className="grid min-h-11 min-w-0 content-center gap-1">
          {spec && <span className="wrap-anywhere text-muted-foreground tabular-nums">{spec}</span>}
          <div id="shot-generation-status" role="status" className="max-h-24 overflow-y-auto empty:hidden">
            {message ? (
              <div className={cn("flex items-start gap-1.5", !error && (active || frameIssue || !model) ? "text-muted-foreground" : "text-destructive")}>
                {!active && <AlertCircle className="mt-0.5 size-4 shrink-0" />}
                <span className="min-w-0 flex-1 wrap-anywhere">{message}</span>
              </div>
            ) : checking ? (
              <span className="sr-only">{copy.shotChecking}</span>
            ) : plan ? (
              <span className="font-medium tabular-nums">
                {budget == null ? copy.shotNoQuote : copy.shotQuotedPrice.replace("{amount}", formatAmount(budget))}
              </span>
            ) : null}
          </div>
        </div>
        <Button
          type="button"
          className="h-11 min-w-28 px-4 @min-[24rem]/action:min-w-32 @min-[32rem]/action:min-w-40"
          aria-describedby="shot-generation-status"
          onClick={recovery?.run ?? onGenerate}
          disabled={recovery ? busy : disabled}
        >
          {busy || checking ? <LoaderCircle className="animate-spin" /> : <Icon />}
          {recovery?.label ?? (checking ? copy.shotChecking : generateLabel)}
          {!recovery && plan && plan.requestCount > 1 && " × " + plan.requestCount}
        </Button>
      </div>
    </div>
  );
}
