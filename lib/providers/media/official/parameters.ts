import type { MediaProviderRequest } from "../types";
import { officialVideoModel } from "./catalog";
import type { VideoModel } from "./contract";

export function durationChoices(definition: VideoModel, resolution?: string) {
  return [...(definition.durationsByResolution?.[resolution?.toLowerCase() ?? ""] ?? definition.durations)].sort((a, b) => a - b);
}

export function videoDefaults(definition: VideoModel, request: Record<string, unknown>) {
  const resolution = String(request.resolution ?? definition.resolutions[0]).trim().toLowerCase();
  const supported = durationChoices(definition, resolution);
  const seconds = supported.includes(definition.durations[0]) ? definition.durations[0] : supported[0];
  return {
    ...request, resolution,
    ratio: String(request.ratio ?? request.aspectRatio ?? definition.ratios?.[0] ?? "16:9"),
    duration: String(request.duration ?? request.durationSeconds ?? seconds).trim().replace(/s?$/i, "s"),
  };
}

export function frameIssue(definition: VideoModel, count: number, paired: boolean) {
  if (paired && !definition.lastFrame) return "该模型不支持首尾帧，请切换模式或模型";
  if ((paired && count !== 2) || (definition.minImages === 2 && count < 2)) return "请选择首帧和尾帧两张图片";
  if (count < (definition.minImages ?? 0)) return "该模型需要首帧，请先选择一张图片";
  if (count > definition.maxImages) return "该模型最多支持 " + definition.maxImages + " 张图片";
}

// Use the same defaults for quotation, persistence and submission.
export function videoParameters(protocol: string, model: string, request: MediaProviderRequest) {
  const definition = officialVideoModel(protocol, model);
  if (!definition) throw new Error("视频渠道与模型不匹配");
  const { duration, ratio, resolution } = videoDefaults(definition, request);
  if (!definition.resolutions.includes(resolution))
    throw new Error("当前模型支持的分辨率为 " + definition.resolutions.join("、"));
  if (definition.ratios && !definition.ratios.includes(ratio)) throw new Error("当前模型不支持此画面比例");
  const durations = durationChoices(definition, resolution);
  const seconds = Number(duration.slice(0, -1));
  if (!/^[1-9]\d*s$/.test(duration) || !durations.includes(seconds))
    throw new Error("当前分辨率可选时长为 " + durations.join("、") + " 秒");
  if (request.referenceAudios?.length) throw new Error("此视频接口不支持参考音频");
  if (!definition.audio && request.audioMode && request.audioMode !== "none")
    throw new Error("该模型不支持原生音轨，请选择独立配音或静音");
  const refs = request.referenceImages ?? [];
  const paired = request.videoMode === "first-last" || refs.some(ref => ref.role === "last_frame");
  const issue = frameIssue(definition, refs.length, paired);
  if (issue) throw new Error(issue);
  if (refs.some((ref, i) => (ref.role === "first_frame" && i !== 0) || (ref.role === "last_frame" && i !== 1)))
    throw new Error("请按首帧、尾帧的顺序选择图片");
  if (definition.lastFrame && definition.maxImages === 2 && refs.length === 2 && refs.some(ref => ref.role === "reference_image") && !paired)
    throw new Error("该模型的第二张图片需作为尾帧，请切换首尾帧模式");
  if (model === "kling-v2-6" && resolution === "720p" && (request.audioMode !== "none" || refs.length > 1))
    throw new Error("可灵 2.6 有声或首尾帧生成需要 1080p");
  if (model === "MiniMax-Hailuo-02" && resolution === "512p" && !refs.length)
    throw new Error("海螺 02 的 512p 规格需要首帧");
  if (model === "wan3.0-video" && refs.some(ref => !ref.role || ref.role === "reference_image") && refs.some(ref => ref.role === "first_frame" || ref.role === "last_frame"))
    throw new Error("万相 3.0 的参考图与首尾帧不能同时使用");
  if (protocol === "grok-video" && refs.length > 1 && !paired) {
    if (resolution === "1080p" || (model === "grok-imagine-video" && seconds > 10))
      throw new Error("Grok 多图参考最高支持 720p，初代模型最多 10 秒");
  }
  return { seconds, resolution, ratio, definition };
}
