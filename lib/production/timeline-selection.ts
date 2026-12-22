import { buildSequentialTimeline, type TimelineSubtitleCue } from "./timeline";

export type QuickClip = { id: string; assetId: string };

export function quickRenderTargetId(episodeId: string) {
  return `quick:${episodeId}`;
}

type AdoptedPanel = {
  id: string;
  panelIndex: number;
  durationSeconds?: number | null;
  videoAssetId: string | null;
  lipSyncAssetId: string | null;
  videoSegments: {
    id: string;
    segmentIndex: number;
    durationSeconds: number;
    videoAssetId: string | null;
  }[];
};

// Keep unavailable clips in the source sequence so later audio and captions
// retain their positions even when an earlier shot hasn't finished generating.
export function adoptedVideoTracks(panels: readonly AdoptedPanel[]) {
  const clips = [...panels].sort((a, b) => a.panelIndex - b.panelIndex).flatMap(panel => {
    const segments = [...panel.videoSegments].sort((a, b) => a.segmentIndex - b.segmentIndex);
    return (segments.length ? segments : [panel]).map(part => ({
      id: part.id,
      panelId: panel.id,
      shotIndex: panel.panelIndex,
      duration: part.durationSeconds,
      videoAssetId: part.videoAssetId,
      lipSyncAssetId: segments.length <= 1 ? panel.lipSyncAssetId : null,
    }));
  });
  return buildSequentialTimeline(clips).tracks;
}

export type SourceRange = { start: number; end: number };

export function selectAdoptedClips(
  panels: readonly AdoptedPanel[],
  selection: readonly QuickClip[],
) {
  const requested = new Map(selection.map(item => [item.id, item.assetId]));
  const source = adoptedVideoTracks(panels);
  const selected = source.filter(clip => requested.has(clip.id) &&
    requested.get(clip.id) === (clip.lipSyncAssetId ?? clip.videoAssetId));
  if (!selected.length || selected.length !== selection.length) {
    throw new Error("选中的视频已变更或不可用，请刷新后重新选择");
  }
  const ranges: SourceRange[] = [];
  for (const clip of selected) {
    const last = ranges.at(-1);
    if (last && last.end === clip.start) last.end = clip.end;
    else ranges.push({ start: clip.start, end: clip.end });
  }
  return {
    timeline: buildSequentialTimeline(selected),
    cut: selected.length === source.length ? undefined : {
      ranges,
      sourceTracks: source.map(({ id, panelId, duration }) => ({ id, panelId, duration })),
    },
  };
}

export function projectSubtitleCues(cues: TimelineSubtitleCue[], ranges: SourceRange[]) {
  function projectTime(time: number) {
    return ranges.reduce((sum, range) => sum + Math.max(0, Math.min(time, range.end) - range.start), 0);
  }
  return cues.flatMap(cue => {
    const start = projectTime(cue.start);
    const end = projectTime(cue.end);
    return end > start ? [{ ...cue, start, end }] : [];
  });
}
