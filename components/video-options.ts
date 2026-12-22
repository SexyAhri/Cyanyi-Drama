import type { VideoModel } from "@/lib/providers/media/official/contract";
import { durationChoices, videoParameters } from "@/lib/providers/media/official/parameters";

type VideoSelection = { ratio?: string; resolution?: string; duration?: string };

/** Model order defines defaults. Sort only the displayed duration choices. */
export function videoOptions(model: VideoModel, selection: VideoSelection) {
  const resolution = selection.resolution && model.resolutions.includes(selection.resolution)
    ? selection.resolution : model.resolutions[0];
  const ratios = model.ratios ?? [];
  const ratio = selection.ratio && ratios.includes(selection.ratio) ? selection.ratio : ratios[0];
  const durations = durationChoices(model, resolution).map(value => value + "s");
  const defaultDuration = model.durations[0] + "s";
  const duration = selection.duration && durations.includes(selection.duration)
    ? selection.duration : durations.includes(defaultDuration) ? defaultDuration : durations[0];
  return { resolution, ratio, duration, durations, ratios, resolutions: model.resolutions };
}

export function videoSubmitIssue(protocol: string, model: VideoModel, request: VideoSelection & { referenceImages: { url: string }[] }) {
  if (!model.maxImages && request.referenceImages.length) return "此模型仅支持文生视频，请移除参考图";
  try {
    videoParameters(protocol, model.id, request);
    return "";
  } catch (error) {
    return error instanceof Error ? error.message : "请选择模型支持的视频参数";
  }
}
