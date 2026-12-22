"use client";

import { useEffect, useRef, useState, type ComponentProps } from "react";
import {
  Check,
  Film,
  ImageIcon,
  Maximize2,
  GalleryHorizontalEnd,
  LoaderCircle,
  RotateCcw,
  Upload,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { getStudioCopy } from "../i18n";
import type { StudioStoryboardPanel } from "../types";
import { mediaTaskExecutionPhaseLabel } from "../workflow-labels";
import { operationErrorMessage } from "../inspector/inspector-view-model";
import { ShotCandidateGrid } from "./shot-candidates";
import { isShotTaskActive, type ShotMediaKind } from "./shot-view-model";

type ShotMonitorProps = ComponentProps<typeof ShotCandidateGrid> & {
  kind: ShotMediaKind;
  panel: StudioStoryboardPanel;
  frameUrl?: string | null;
  reviewSuggested: boolean;
  uploading: boolean;
  onUpload: () => void;
};

export function ShotMonitor({
  kind,
  panel,
  frameUrl,
  uploading,
  onUpload,
  reviewSuggested,
  ...history
}: ShotMonitorProps) {
  const {
    locale,
    candidates,
    onSelect,
    isSelecting,
    onTaskAction,
    busyTaskId,
  } = history;
  const copy = getStudioCopy(locale);
  const en = locale === "en";
  const [previewId, setPreviewId] = useState("");
  const player = useRef<HTMLVideoElement>(null);
  const expandedPlayer = useRef<HTMLVideoElement>(null);
  const [expanded, setExpanded] = useState(false);
  const versions = candidates.filter((item) => item.url);
  const current = versions.find((item) => item.id === previewId) ?? versions[0];
  useEffect(() => {
    const video = player.current;
    if (!video || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(entries => {
      if (!entries[0]?.isIntersecting) video.pause();
    });
    observer.observe(video);
    return () => observer.disconnect();
  }, [current?.id]);
  const image = kind === "image" ? current?.url : current ? null : frameUrl;
  const running = candidates.filter((item) =>
    item.task && isShotTaskActive(item.task),
  );
  const failedPart = candidates.find(item => item.status === "failed" && item.task &&
    panel.videoSegments.some(part => !part.videoAssetId && part.taskId === item.task?.id));
  const task =
    running[0]?.task ?? failedPart?.task ??
    (candidates[0]?.status === "failed" ? candidates[0].task : undefined);
  const number = String(panel.panelIndex + 1).padStart(2, "0");
  const adopt =
    kind === "video"
      ? en
        ? "Use video"
        : "选用视频"
      : en
        ? "Use as first frame"
        : "选为首帧";
  const upload = kind === "video" ? copy.uploadVideo : copy.uploadImage;
  return (
    <section data-shot-monitor className="flex min-w-0 flex-col gap-3">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
        <h2 className="mr-auto text-sm font-semibold">
          <span className="tabular-nums @min-[46rem]:hidden">{copy.panel} {number} · </span>
          {kind === "image" ? copy.shotFramePreview : copy.shotVideoPreview}
        </h2>
        {(current?.url || image) && <Dialog open={expanded} onOpenChange={open => {
          if (open) {
            player.current?.pause();
          } else if (expandedPlayer.current && player.current) {
            const video = expandedPlayer.current;
            video.pause();
            if (video.readyState >= 1 && video.currentSrc === player.current.currentSrc)
              player.current.currentTime = video.currentTime;
          }
          setExpanded(open);
        }}>
          <DialogTrigger render={<Button variant="ghost" size="sm" className="gap-1" />}>
            <Maximize2 />{en ? "Enlarge" : "放大"}
          </DialogTrigger>
          <DialogContent className="max-h-[94dvh] w-[96vw] gap-3 overflow-hidden sm:max-w-[94vw]">
            <DialogHeader>
              <DialogTitle>{copy.panel} {number} · {current?.kind === "video" ? copy.videos : copy.images}</DialogTitle>
            </DialogHeader>
            {current?.kind === "video" && current.url ? (
              <video ref={expandedPlayer} className="h-[78dvh] w-full bg-black object-contain" controls playsInline
                src={current.url} onLoadedMetadata={event => {
                  if (player.current) event.currentTarget.currentTime = player.current.currentTime;
                }} />
            ) : image ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img className="h-[78dvh] w-full object-contain" src={image} alt={copy.images} />
            ) : null}
          </DialogContent>
        </Dialog>}
        <Button
          variant="outline"
          size="sm"
          onClick={onUpload}
          disabled={uploading}
        >
          {uploading ? <LoaderCircle className="animate-spin" /> : <Upload />}
          {upload}
        </Button>
      </div>

      <div className={cn(
        "relative flex aspect-video min-h-36 w-full shrink-0 items-center justify-center overflow-hidden rounded-lg",
        current?.url || image
          ? "max-h-[46dvh] bg-black/90 @min-[46rem]:aspect-[4/3]"
          : "max-h-[34dvh] border bg-muted/50 dark:bg-black/20",
      )}>
        {current?.url && current.kind === "video" ? (
          <video
            key={current.id}
            ref={player}
            className="absolute inset-0 size-full object-contain"
            aria-label={copy.videos}
            controls
            playsInline
            preload="metadata"
            src={current.url}
          />
        ) : image ? (
          <>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              className="absolute inset-0 size-full object-contain"
              src={image}
              alt={copy.images}
            />
            {kind === "video" && (
              <span className="absolute bottom-2 left-2 rounded-sm bg-background/90 px-2 py-1 text-xs">
                {en ? "First frame" : "首帧预览"}
              </span>
            )}
          </>
        ) : (
          <div className="flex flex-col items-center gap-2 text-sm text-muted-foreground">
            {running.length ? (
              <LoaderCircle className="animate-spin" />
            ) : (
              kind === "image" ? <ImageIcon className="size-8" strokeWidth={1.4} /> : <Film className="size-8" strokeWidth={1.4} />
            )}
            {running.length
              ? en
                ? "Generating…"
                : "生成中…"
              : kind === "image"
                ? en
                  ? "No still yet"
                  : "尚无图片"
                : en
                  ? "No video yet"
                  : "尚无视频"}
          </div>
        )}
      </div>

      {task && (
        <div role="status" className="flex shrink-0 items-center gap-2 text-xs">
          {!isShotTaskActive(task) ? (
            <span className="min-w-0 flex-1 wrap-anywhere text-destructive">
              {failedPart?.segmentIndex !== undefined &&
                (en ? "Part " + (failedPart.segmentIndex + 1) + " · " : "片段 " + (failedPart.segmentIndex + 1) + " · ")}
              {operationErrorMessage(task.error, locale) || copy.actionFailed}
            </span>
          ) : (
            <span className="min-w-0 flex-1 text-muted-foreground">
              {mediaTaskExecutionPhaseLabel(locale, task.executionPhase)} ·{" "}
              {task.progress}%{running.length > 1 && " × " + running.length}
            </span>
          )}
          <Button
            size="sm"
            variant="outline"
            disabled={busyTaskId === task.id}
            onClick={() =>
                onTaskAction(task, isShotTaskActive(task) ? "cancel" : "retry")
            }
          >
            {!isShotTaskActive(task) ? (
              <>
                <RotateCcw />
                {copy.retry}
              </>
            ) : (
              copy.cancelTask
            )}
          </Button>
        </div>
      )}

      {candidates.length > 0 && (
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <Dialog>
            <DialogTrigger render={<Button variant="outline" size="sm" />}>
              <GalleryHorizontalEnd />
              {en ? "History" : "历史对比"} · {candidates.length}
            </DialogTrigger>
            <DialogContent className="max-h-[88dvh] grid-rows-[auto_minmax(0,1fr)] sm:max-w-5xl">
              <DialogHeader>
                <DialogTitle>
                  {copy.panel} {number} ·{" "}
                  {kind === "video" ? copy.videos : copy.images}
                </DialogTitle>
              </DialogHeader>
              <div className="min-h-0 overflow-y-auto p-1">
                <ShotCandidateGrid {...history} />
              </div>
            </DialogContent>
          </Dialog>
          {current?.segmentIndex !== undefined && (
            <span className="text-xs text-muted-foreground">
              {en ? "Segment" : "片段"} {current.segmentIndex + 1}/
              {current.segmentCount}
            </span>
          )}
          {current?.selected ? (
            <span className="ml-auto inline-flex items-center gap-1 text-xs text-status-success">
              <Check className="size-4" />
              {en ? "In use" : "已选用"}
            </span>
          ) : (
            current?.assetId && (
              <Button
                size="sm"
                className="ml-auto"
                disabled={isSelecting}
                onClick={() => onSelect(current)}
              >
                {isSelecting ? (
                  <LoaderCircle className="animate-spin" />
                ) : (
                  <Check />
                )}
                {adopt}
              </Button>
            )
          )}
        </div>
      )}
      {current?.configurationStale && (
        <p className="text-xs text-status-warning">
          {en
            ? "Older source or settings. Review this version before using it."
            : "此版本使用旧素材或设置，选用前请复核。"}
        </p>
      )}
      {versions.length > 1 && (
        <div className="flex shrink-0 gap-1 overflow-x-auto pb-1">
          {versions.map((item, index) => (
            <button
              key={item.id}
              type="button"
              aria-pressed={item.id === current?.id}
              className={cn(
                "flex shrink-0 items-center gap-1.5 rounded-md border p-1 pr-2 text-xs hover:bg-muted",
                current?.id === item.id && "border-foreground bg-muted",
              )}
              onClick={() => setPreviewId(item.id)}
            >
              {kind === "image" ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  loading="lazy"
                  alt=""
                  className="h-8 w-12 rounded-sm object-cover"
                  src={item.url!}
                />
              ) : (
                <Film aria-hidden className="m-1.5 size-4" />
              )}
              {item.segmentIndex === undefined
                ? "V" + (versions.length - index)
                : (en ? "Part " : "片段 ") + (item.segmentIndex + 1)}
              {item.selected && (
                <Check
                  className="size-3"
                  aria-label={en ? "In use" : "已选用"}
                />
              )}
            </button>
          ))}
        </div>
      )}

      {reviewSuggested && (
        <p className="text-xs text-status-warning">
          {en
            ? "Storyboard has review notes. You can still try this shot."
            : "分镜设计中有待复核建议，可继续试拍。"}
        </p>
      )}
    </section>
  );
}
