"use client";

import {
  ArrowUpRight,
  Check,
  Clapperboard,
  Download,
  LoaderCircle,
  Play,
  RefreshCw,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Button, buttonVariants } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  NativeSelect,
  NativeSelectOption,
} from "@/components/ui/native-select";
import { quickRenderTargetId } from "@/lib/production/timeline-selection";
import { cn } from "@/lib/utils";
import {
  controlStudioMediaTask,
  loadStudioProjectAssets,
  loadStudioStoryboard,
  renderStudioTimeline,
} from "../api";
import type { ProjectMediaAsset, StudioStoryboardPanel } from "../types";
import type { DeliveryWorkspaceProps } from "./delivery-workspace";
import {
  quickClipRows,
  quickClipTiming,
  quickOutputs,
  renderError,
} from "./quick-export-view-model";

const resolutions = ["720p", "1080p", "2160p"];
const ratios = ["16:9", "9:16", "1:1", "4:3", "3:4"];
const emptySources = {
  panels: [] as StudioStoryboardPanel[],
  assets: [] as ProjectMediaAsset[],
};

export function QuickExport({
  active,
  episode,
  locale,
  snapshot,
  onRefresh,
  onContextChange,
  onOpenPanel,
}: DeliveryWorkspaceProps & { active: boolean }) {
  const en = locale === "en";
  const { id: projectId, config } = snapshot.project;
  const targetId = quickRenderTargetId(episode.id);
  const tasks = snapshot.tasks.filter((task) => task.episodeId === episode.id);
  const latest = tasks
    .filter(
      (task) =>
        task.targetType === "editor_render" && task.targetId === targetId,
    )
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
  const rendering = latest && ["queued", "running"].includes(latest.status);
  const adoptedRevision = tasks
    .filter(
      (task) =>
        task.status === "succeeded" &&
        (task.targetType === "storyboard_panel" ||
          task.targetType === "lip_sync") &&
        (task.kind === "video" || task.kind === "lipsync"),
    )
    .map((task) => task.updatedAt)
    .sort()
    .at(-1);
  const [revision, setRevision] = useState(0);
  const [sources, setSources] = useState(emptySources);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [omitted, setOmitted] = useState(new Set<string>());
  const [previewId, setPreviewId] = useState("");
  const [sourceTiming, setSourceTiming] = useState<{ id: string; duration: number }>();
  const [ratio, setRatio] = useState(
    ratios.includes(config.videoRatio) ? config.videoRatio : "16:9",
  );
  const [resolution, setResolution] = useState(
    resolutions.includes(config.videoResolution)
      ? config.videoResolution
      : "1080p",
  );
  const [failedUrl, setFailedUrl] = useState("");

  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    setLoading(true);
    setLoadError("");
    Promise.all([
      loadStudioStoryboard(projectId, episode.id, controller.signal, true),
      loadStudioProjectAssets(projectId, controller.signal, true),
    ])
      .then(([story, assets]) => {
        if (!controller.signal.aborted)
          setSources({ panels: story.storyboard?.panels ?? [], assets });
      })
      .catch((cause) => {
        if (!controller.signal.aborted)
          setLoadError(String(cause instanceof Error ? cause.message : cause));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [active, projectId, episode.id, revision, adoptedRevision]);

  const rows = useMemo(
    () => quickClipRows(sources.panels, sources.assets, snapshot.tasks),
    [sources, snapshot.tasks],
  );
  const ready = rows.filter((row) => row.asset);
  const available = rows.filter((row) => row.status === "available").length;
  const missing = rows.length - available - ready.length;
  const quickClips = ready.flatMap((row) =>
    row.asset && !omitted.has(row.id)
      ? [{ id: row.id, assetId: row.asset.id }]
      : [],
  );
  const duration = ready.reduce(
    (sum, row) => sum + (omitted.has(row.id) ? 0 : row.duration),
    0,
  );
  const all = ready.length > 0 && quickClips.length === ready.length;
  const outputs = quickOutputs(tasks, sources.assets, targetId);
  const output = outputs.find((item) => item.id === previewId);
  const clip = output
    ? null
    : (ready.find((item) => item.id === previewId) ?? ready[0]);
  const preview = output ?? clip?.asset ?? outputs[0];
  const shotLabel = en ? "Shot" : "镜头";

  useEffect(() => {
    if (!active) return;
    onContextChange(
      clip
        ? {
            id: clip.panelId!,
            kind: "panel",
            label: `${shotLabel} ${clip.number}`,
            metadata: { duration: clip.duration, shotIndex: clip.shotIndex },
          }
        : undefined,
    );
  }, [active, clip, onContextChange, shotLabel]);

  async function submit(action: "render" | "cancel" | "retry") {
    setBusy(true);
    setError("");
    try {
      if (action === "render") {
        const input = { ratio, resolution, fps: 24, quickClips };
        await renderStudioTimeline(projectId, episode.id, input);
        toast.success(en ? "Export queued" : "已提交成片合成任务");
      } else if (latest) await controlStudioMediaTask(latest.id, action);
      await onRefresh();
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : en
            ? "Export failed"
            : "操作失败",
      );
    } finally {
      setBusy(false);
    }
  }

  const message =
    error ||
    loadError ||
    (latest?.status === "failed"
      ? (latest.error?.message ?? (en ? "Export failed" : "合成失败"))
      : "");
  return (
    <div className="min-w-0">
      <div className="flex min-w-0 flex-wrap items-center gap-2 border-b py-2">
        <div
          className="mr-auto flex items-center gap-2 text-xs tabular-nums"
          aria-live="polite"
        >
          <span>
            {en ? "Selected" : "已选"} {quickClips.length} / {rows.length}{" "}
            {en ? "clips" : "段"}
          </span>
          <span className="text-muted-foreground">{duration.toFixed(1)} s</span>
        </div>
        <div className="flex max-w-full flex-wrap items-center gap-1.5">
          <NativeSelect
            className="w-fit"
            size="sm"
            aria-label={en ? "Aspect ratio" : "画幅"}
            value={ratio}
            onChange={(event) => setRatio(event.target.value)}
          >
            {ratios.map((value) => (
              <NativeSelectOption key={value} value={value}>
                {value}
              </NativeSelectOption>
            ))}
          </NativeSelect>
          <NativeSelect
            className="w-fit"
            size="sm"
            aria-label={en ? "Resolution" : "分辨率"}
            value={resolution}
            onChange={(event) => setResolution(event.target.value)}
          >
            {resolutions.map((value) => (
              <NativeSelectOption key={value} value={value}>
                {value}
              </NativeSelectOption>
            ))}
          </NativeSelect>
          <Button
            size="sm"
            onClick={() => void submit("render")}
            disabled={
              busy || rendering || loading || !!loadError || !quickClips.length
            }
          >
            {rendering || busy ? (
              <LoaderCircle className="animate-spin" />
            ) : (
              <Clapperboard />
            )}
            {rendering
              ? latest.status === "queued"
                ? en
                  ? "Queued"
                  : "排队中"
                : en
                  ? "Rendering"
                  : "合成中"
              : en
                ? "Export MP4"
                : "合成 MP4"}
          </Button>
          {rendering && (
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => void submit("cancel")}
            >
              {en ? "Cancel" : "取消"}
            </Button>
          )}
        </div>
      </div>
      {message && (
        <div
          role="alert"
          className="flex min-w-0 flex-wrap items-center gap-2 border-b py-2 text-xs text-destructive"
        >
          <span className="min-w-0 flex-1 break-words">
            {renderError(message, en)}
          </span>
          {latest?.status === "failed" && latest.error?.retryable && (
            <Button
              size="sm"
              disabled={busy}
              variant="outline"
              onClick={() => void submit("retry")}
            >
              {en ? "Retry export" : "重试原任务"}
            </Button>
          )}
        </div>
      )}
      {latest?.status === "canceled" && (
        <p className="pt-2 text-xs text-muted-foreground" role="status">
          {en ? "Export canceled" : "合成已取消"}
        </p>
      )}
      <div className={cn("grid min-w-0 gap-x-5", preview && "@min-[46rem]:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]")}>
        {preview && <section className="min-w-0 @min-[46rem]:col-start-2 @min-[46rem]:row-start-1">
            <div className="pt-3">
              <div className="flex h-[clamp(10rem,29dvh,19rem)] min-w-0 items-center justify-center overflow-hidden rounded-md bg-muted @min-[46rem]:h-[clamp(14rem,42dvh,32rem)]">
                {active &&
                  (failedUrl === preview.url ? (
                    <Button variant="outline" onClick={() => setFailedUrl("")}>
                      {en ? "Retry playback" : "重新加载视频"}
                    </Button>
                  ) : (
                    <video
                      key={preview.id}
                      src={preview.url ?? undefined}
                      controls
                      playsInline
                      preload="metadata"
                  onLoadedMetadata={event => setSourceTiming({ id: preview.id, duration: event.currentTarget.duration })}
                      className="size-full object-contain"
                      onError={() => setFailedUrl(preview.url ?? "")}
                      aria-label={
                        clip
                          ? `${shotLabel} ${clip.number}`
                          : en
                            ? "Export preview"
                            : "成片预览"
                      }
                    />
                  ))}
              </div>
            <p className="mt-2 text-xs leading-relaxed text-muted-foreground tabular-nums">
                {clip
                ? `${shotLabel} ${clip.number} · ${quickClipTiming(
                    clip.duration, sourceTiming?.id === preview.id ? sourceTiming.duration : undefined, en,
                  )}`
                  : `${en ? "Export" : "成片"} · ${new Date(preview.createdAt).toLocaleString(locale)}`}
              </p>
            </div>
          {outputs.length > 0 && (
            <section className="mt-3 border-t pt-2">
              <h3 className="text-xs font-medium" aria-live="polite">
                {en ? "Exports" : "已生成成片"} · {outputs.length}
              </h3>
              <div className="max-h-48 overflow-y-auto">
                {outputs.map((item, index) => {
                  const version = outputs.length - index;
                  const name = `${episode.name}-v${version}.mp4`;
                  return (
                    <div
                      key={item.id}
                      className={cn(
                        "flex min-w-0 items-center gap-2 border-b py-1",
                        preview?.id === item.id && "bg-accent text-primary",
                      )}
                    >
                      <button
                        type="button"
                        aria-current={preview?.id === item.id ? "true" : undefined}
                        className="flex min-h-9 min-w-0 flex-1 items-center gap-2 truncate px-1 text-left text-xs hover:underline"
                        onClick={() => setPreviewId(item.id)}
                      >
                        <Play className="size-3.5 shrink-0" />
                        <span className="font-medium">V{version}</span>
                        <span className="truncate">
                          {new Date(item.createdAt).toLocaleString(locale)}
                        </span>
                        {typeof item.metadata.panelCount === "number" && (
                          <span className="shrink-0 text-muted-foreground">
                          {item.metadata.panelCount} {en ? (item.metadata.panelCount === 1 ? "clip" : "clips") : "段"}
                          </span>
                        )}
                      </button>
                      <a
                        className={buttonVariants({
                          size: "sm",
                          variant: "ghost",
                        })}
                        href={item.url}
                        download={name}
                        aria-label={`${en ? "Download" : "下载"} ${name}`}
                      >
                        <Download />
                        {en ? "Download" : "下载"}
                      </a>
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </section>}
        <section className="min-w-0 @min-[46rem]:col-start-1 @min-[46rem]:row-start-1">
          <div className="flex min-h-11 flex-wrap items-center gap-2 border-b pl-2 text-xs">
            <Checkbox
              aria-label={en ? "Select all videos" : "全选已采用视频"}
              checked={all}
              disabled={!ready.length}
              indeterminate={!all && quickClips.length > 0}
              onCheckedChange={(checked) =>
                setOmitted(
                  checked ? new Set() : new Set(ready.map((item) => item.id)),
                )
              }
            />
            <span>
              {en ? "Adopted videos" : "已采用视频"} · {ready.length}
            </span>
            {available > 0 && (
              <span className="text-muted-foreground">
                {en ? "To adopt" : "待选用"} · {available}
              </span>
            )}
            {missing > 0 && (
              <span className="text-muted-foreground">
                {en ? "Pending" : "待补"} · {missing}
              </span>
            )}
            <Button
              className="ml-auto"
              size="sm"
              variant="ghost"
              disabled={loading || busy}
              onClick={() => {
                setRevision((value) => value + 1);
                setError("");
                void onRefresh();
              }}
            >
              <RefreshCw className={cn(loading && "animate-spin")} />
              {en ? "Refresh" : "刷新"}
            </Button>
          </div>
          {!rows.length && !loadError && (
            <div className="py-8 text-center text-sm text-muted-foreground">
              {loading ? (en ? "Loading clips…" : "正在载入视频…") : (
                <Button size="sm" variant="outline" onClick={() => onOpenPanel()}>
                  <Clapperboard /> {en ? "Open storyboard" : "去拆镜"}
                </Button>
              )}
            </div>
          )}
          <div className="min-w-0 divide-y @min-[46rem]:max-h-[max(18rem,calc(100dvh-16rem))] @min-[46rem]:overflow-y-auto">
            {rows.map((item) => (
              <div
                key={item.id}
                className={cn(
                  "flex min-w-0 items-center gap-3 pl-2",
                  clip?.id === item.id ? "bg-accent text-primary" : "hover:bg-muted/60",
                )}
              >
                <Checkbox
                  aria-label={`${en ? "Include" : "选择"} ${shotLabel} ${item.number}`}
                  checked={!!item.asset && !omitted.has(item.id)}
                  disabled={!item.asset}
                  onCheckedChange={(checked) =>
                    setOmitted((current) => {
                      const next = new Set(current);
                      if (checked) next.delete(item.id);
                      else next.add(item.id);
                      return next;
                    })
                  }
                />
                <button
                  type="button"
                  aria-pressed={item.asset ? clip?.id === item.id : undefined}
                  onClick={() => item.asset ? setPreviewId(item.id) : onOpenPanel(item.panelId, item.status !== "missing")}
                  className="flex min-h-12 min-w-0 flex-1 items-center gap-2 pr-2 text-left text-xs disabled:text-muted-foreground"
                >
                  <span className="w-9 shrink-0 font-mono">{item.number}</span>
                  <span
                    className="min-w-0 flex-1 truncate"
                    title={item.description ?? undefined}
                  >
                    {item.description || `${shotLabel} ${item.number}`}
                  </span>
                  {item.asset ? (
                    <>
                      <span className="text-muted-foreground tabular-nums">
                        {item.duration.toFixed(1)} s
                      </span>
                      {clip?.id === item.id ? (
                        <Check className="size-3.5 shrink-0" />
                      ) : (
                        <Play className="size-3.5 shrink-0" />
                      )}
                    </>
                  ) : (
                    <span className="inline-flex shrink-0 items-center gap-1 font-medium">
                      {item.status === "available" ? en ? "Choose video" : "去选用"
                        : item.status === "generating" ? en ? "In progress" : "生成中"
                        : item.status === "failed" ? en ? "Review failure" : "查看失败"
                        : item.status === "unavailable" ? en ? "Replace video" : "重新选用"
                        : en ? "Generate" : "去生成"}
                      <ArrowUpRight className="size-3.5" />
                    </span>
                  )}
                </button>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
