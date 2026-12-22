import type { MediaAsset } from "@/lib/media/task-contract";
import { stripAudioFromVideoUrl, stripAudioFromVideoBytes, inspectVideoBytes } from "@/lib/providers/local/ffmpeg-video";
import { isOfficialVideoProtocol } from "@/lib/providers/media/official/catalog";
import { downloadOfficialVideo } from "@/lib/providers/media/official/download";
import { storeMediaBytes } from "@/lib/storage";
import { inspectImageBytes } from "@/lib/providers/local/image-inspection";

export async function storeGeneratedMediaAsset(input: {
  asset: MediaAsset;
  verifiedVideo?: Uint8Array;
  storageKey: string;
  stripVideoAudio: boolean;
  expectedImageRatio?: string;
  signal?: AbortSignal;
  videoValidation?: { requireAudio: boolean; expectedDurationSeconds?: number };
  onExecutionPhase?: (phase: "downloading" | "saving") => Promise<void>;
}) {
  const official = isOfficialVideoProtocol(input.asset.metadata?.protocol);
  if (input.asset.kind === "video" && (official || input.videoValidation || input.stripVideoAudio)) {
    await input.onExecutionPhase?.("downloading");
    let bytes: Uint8Array;
    if (official) {
      bytes = input.verifiedVideo ?? await downloadOfficialVideo(input.asset.url, input.signal);
      if (input.stripVideoAudio) bytes = await stripAudioFromVideoBytes(bytes);
    } else if (input.stripVideoAudio) {
      bytes = await stripAudioFromVideoUrl(input.asset.url);
    } else {
      const response = await fetch(input.asset.url, { cache: "no-store", signal: input.signal ?? AbortSignal.timeout(120_000) });
      if (!response.ok) throw new Error(`VIDEO_OUTPUT_DOWNLOAD_FAILED:${response.status}`);
      bytes = new Uint8Array(await response.arrayBuffer());
    }
    if (input.videoValidation) {
      const inspection = await inspectVideoBytes(bytes, input.stripVideoAudio
        ? { ...input.videoValidation, requireAudio: false } : input.videoValidation);
      if (input.stripVideoAudio && inspection.hasAudio) throw new Error("VIDEO_OUTPUT_AUDIO_NOT_REMOVED");
      input.asset.durationSeconds = inspection.durationSeconds;
      input.asset.metadata = { ...input.asset.metadata, audioValidation: inspection };
    }
    await input.onExecutionPhase?.("saving");
    return storeMediaBytes(bytes, input.storageKey, input.asset.mimeType ?? "video/mp4");
  }
  if (!input.stripVideoAudio) {
    const isDataUrl = input.asset.url.startsWith("data:");
    await input.onExecutionPhase?.(isDataUrl ? "saving" : "downloading");
    const response = isDataUrl
      ? null
      : await fetch(input.asset.url, { cache: "no-store", signal: input.signal });
    if (response && !response.ok)
      throw new Error(`MEDIA_DOWNLOAD_FAILED:${response.status}`);
    const bytes = isDataUrl
      ? dataUrlBytes(input.asset.url)
      : new Uint8Array(await response!.arrayBuffer());
    const contentType = input.asset.mimeType || response?.headers.get("content-type") || undefined;
    if (input.asset.kind === "image") {
      const inspection = await inspectImageBytes(bytes);
      input.asset.width = inspection.width;
      input.asset.height = inspection.height;
      const [expectedWidth, expectedHeight] = (input.expectedImageRatio ?? "").split(":").map(Number);
      const expectedRatio = expectedWidth > 0 && expectedHeight > 0 ? expectedWidth / expectedHeight : undefined;
      input.asset.metadata = { ...input.asset.metadata, imageInspection: { ...inspection,
        ...(expectedRatio ? { requestedRatio: input.expectedImageRatio, aspectMismatch: Math.abs(inspection.width / inspection.height / expectedRatio - 1) > 0.01 } : {}),
      } };
    }
    if (!isDataUrl) await input.onExecutionPhase?.("saving");
    return storeMediaBytes(bytes, input.storageKey, contentType);
  }
  throw new Error(`VIDEO_AUDIO_STRIP_KIND_INVALID:${input.asset.kind}`);
}

function dataUrlBytes(value: string) {
  const match = value.match(/^data:([^,]*?),([\s\S]*)$/);
  if (!match) throw new Error("MEDIA_DATA_URL_INVALID");
  const encoded = match[2];
  return new Uint8Array(/;base64/i.test(match[1])
    ? Buffer.from(encoded, "base64")
    : Buffer.from(decodeURIComponent(encoded)));
}
