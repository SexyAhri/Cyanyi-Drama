import type { MediaAsset, MediaTaskKind } from "@/lib/media/task-contract";
import type { RenderSpecification } from "@/lib/providers/local/render-spec";

export type GuardedTimelineSegment = {
  url?: string;
  storageKey?: string;
  panelIndex: number;
  segmentId?: string;
  kind?: "image" | "video";
  durationSeconds?: number;
};

export function assertTimelineRenderBehavior(input: {
  segments: GuardedTimelineSegment[];
  specification: RenderSpecification;
}) {
  if (!input.segments.length) throw new Error("TIMELINE_RENDER_SEGMENTS_EMPTY");
  if (input.segments.length > 1000)
    throw new Error("TIMELINE_RENDER_SEGMENTS_LIMIT_EXCEEDED");
  const panels = new Map<number, Set<string>>();
  for (const segment of input.segments) {
    if (!Number.isInteger(segment.panelIndex) || segment.panelIndex < 0)
      throw new Error("TIMELINE_RENDER_PANEL_INDEX_INVALID");
    // A whole shot and its subclips cannot coexist in the same render.
    const parts = panels.get(segment.panelIndex);
    const part = segment.segmentId?.trim() ?? "";
    if (parts && (!part || parts.has("") || parts.has(part)))
      throw new Error(`TIMELINE_RENDER_PANEL_DUPLICATE:${segment.panelIndex}`);
    if (parts) parts.add(part);
    else panels.set(segment.panelIndex, new Set([part]));
    if (segment.url) assertFetchableMediaUrl(segment.url);
    else if (!segment.storageKey?.trim())
      throw new Error("TIMELINE_RENDER_MEDIA_SOURCE_REQUIRED");
    if (
      segment.durationSeconds !== undefined &&
      (!Number.isFinite(segment.durationSeconds) ||
        segment.durationSeconds < 0.1 ||
        segment.durationSeconds > 300)
    )
      throw new Error(`TIMELINE_RENDER_DURATION_INVALID:${segment.panelIndex}`);
  }
  if (
    input.specification.width % 2 ||
    input.specification.height % 2 ||
    input.specification.pixelFormat !== "yuv420p" ||
    input.specification.videoCodec !== "libx264"
  )
    throw new Error("TIMELINE_RENDER_SPECIFICATION_UNSAFE");
}

export function assertMediaTaskOutputBehavior(input: {
  taskKind: MediaTaskKind;
  output: MediaAsset[];
}) {
  if (!input.output.length) throw new Error("MEDIA_TASK_OUTPUT_EMPTY");
  const ids = new Set<string>();
  for (const asset of input.output) {
    if (!asset.id.trim()) throw new Error("MEDIA_TASK_ASSET_ID_REQUIRED");
    if (ids.has(asset.id)) throw new Error(`MEDIA_TASK_ASSET_ID_DUPLICATE:${asset.id}`);
    ids.add(asset.id);
    assertFetchableMediaUrl(asset.url);
    const compatible =
      asset.kind === input.taskKind ||
      (input.taskKind === "lipsync" && asset.kind === "video");
    if (!compatible)
      throw new Error(`MEDIA_TASK_ASSET_KIND_MISMATCH:${input.taskKind}:${asset.kind}`);
  }
}

function assertFetchableMediaUrl(value: string) {
  if (value.startsWith("data:")) return;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("MEDIA_URL_INVALID");
  }
  if (!['http:', 'https:'].includes(url.protocol))
    throw new Error(`MEDIA_URL_PROTOCOL_UNSUPPORTED:${url.protocol}`);
}
