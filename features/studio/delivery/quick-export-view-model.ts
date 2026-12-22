import type { MediaTask } from "@/lib/media/task-contract";
import { adoptedVideoTracks } from "@/lib/production/timeline-selection";
import type { ProjectMediaAsset, StudioStoryboardPanel } from "../types";
import { buildShotMediaCandidates, isShotTaskActive } from "../shots/shot-view-model";

export function quickClipRows(
  panels: StudioStoryboardPanel[],
  assets: ProjectMediaAsset[],
  tasks: MediaTask[] = [],
) {
  const byId = new Map(assets.map((asset) => [asset.id, asset]));
  const shots = new Map(panels.map((panel) => [panel.id, panel]));
  const versions = new Map(panels.map(panel => [
    panel.id, buildShotMediaCandidates(panel, "video", assets, tasks),
  ]));
  return adoptedVideoTracks(panels).map((track) => {
    const panel = shots.get(track.panelId!)!;
    const segment = panel.videoSegments.find((item) => item.id === track.id);
    const assetId = track.lipSyncAssetId ?? track.videoAssetId;
    const saved = assetId ? byId.get(assetId) : undefined;
    const asset = saved?.url && (saved.kind === "video" || saved.kind === "lipsync") ? saved : null;
    const candidates = versions.get(panel.id)!.filter(item =>
      panel.videoSegments.length <= 1 || item.segmentIndex === segment?.segmentIndex,
    );
    const status = asset ? "adopted" :
      candidates.some(item => item.url && item.id !== assetId) ? "available" :
      candidates.some(item => item.task && isShotTaskActive(item.task)) ? "generating" :
      candidates.some(item => item.status === "failed") ? "failed" :
      assetId ? "unavailable" : "missing";
    const number = String(track.shotIndex + 1).padStart(2, "0");
    return {
      ...track,
      number:
        segment && panel.videoSegments.length > 1
          ? `${number}.${segment.segmentIndex + 1}`
          : number,
      description:
        segment?.action ||
        panel.description ||
        panel.locationName ||
        panel.videoPrompt,
      panelId: panel.id,
      asset,
      status,
    };
  });
}

// Quick export preserves the shot timing so later audio and captions stay in sync.
export function quickClipTiming(duration: number, source: number | undefined, en: boolean) {
  const target = en ? `Export ${duration.toFixed(1)}s` : `成片 ${duration.toFixed(1)} 秒`;
  if (!source || !Number.isFinite(source) || source <= 0 || Math.abs(duration - source) < 0.05)
    return target;
  const length = source.toFixed(1);
  if (source > duration) return en
    ? `Source ${length}s · Trimmed to ${duration.toFixed(1)}s`
    : `原片 ${length} 秒 · 成片截取前 ${duration.toFixed(1)} 秒`;
  const hold = (duration - source).toFixed(1);
  return en
    ? `Source ${length}s · Hold last frame for ${hold}s · ${target}`
    : `原片 ${length} 秒 · 末帧停留 ${hold} 秒 · ${target}`;
}

export function quickOutputs(
  tasks: MediaTask[],
  assets: ProjectMediaAsset[],
  targetId: string,
) {
  const history = new Map(
    assets.flatMap((asset) =>
      asset.sourceTargetType === "editor_render" &&
      asset.sourceTargetId === targetId &&
      asset.taskStatus === "succeeded" &&
      asset.url
        ? [
            [
              asset.id,
              {
                id: asset.id,
                url: asset.url,
                createdAt: asset.createdAt,
                metadata: asset.metadata,
              },
            ] as const,
          ]
        : [],
    ),
  );
  for (const task of tasks) {
    const output = task.output?.[0];
    if (
      task.targetType === "editor_render" &&
      task.targetId === targetId &&
      task.status === "succeeded" &&
      output?.url &&
      !history.has(output.id)
    ) {
      history.set(output.id, {
        id: output.id,
        url: output.url,
        createdAt: task.completedAt ?? task.updatedAt,
        metadata: output.metadata ?? {},
      });
    }
  }
  return [...history.values()].sort((a, b) =>
    b.createdAt.localeCompare(a.createdAt),
  );
}

export function renderError(message: string, en: boolean) {
  if (/FFMPEG_NOT_FOUND/.test(message))
    return en
      ? "The video encoder is unavailable. Check FFmpeg on the rendering server."
      : "合成服务找不到视频编码器，请检查服务端 FFmpeg 配置。";
  if (/TIMELINE_RENDER_FFMPEG_FAILED/.test(message))
    return en
      ? "Video encoding failed. Check playback of the selected clips, then try exporting again."
      : "视频编码失败，请检查所选片段能否正常播放，再重新合成。";
  if (/TIMELINE_RENDER_SOURCE_AUDIO_MISSING/.test(message))
    return en
      ? "A selected clip needs its original dialogue track. Adopt a version with audio."
      : "所选片段缺少原声对白，请采用带声音的视频。";
  if (
    /TIMELINE_RENDER_DIALOGUE_AUDIO|TIMELINE_RENDER_AUDIO_TRACK/.test(message)
  )
    return en
      ? "A required audio track is missing. Check the episode mix."
      : "缺少后期音轨，请检查本集声音合成结果。";
  if (/SUBTITLE/.test(message))
    return en
      ? "Check subtitle timing and matching shots, or adjust captions in the advanced timeline."
      : "请检查台词与镜头匹配、字幕时长，或在高级时间线中调整字幕。";
  return message;
}
