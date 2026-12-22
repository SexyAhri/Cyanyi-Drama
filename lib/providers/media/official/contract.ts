export type VideoPrice = { source: string; note: string; estimated?: boolean; unit?: "second" | "request"; prices: { default: string } & Record<string, string> };
export type VideoModel = {
  id: string; name: string; durations: number[]; resolutions: string[]; ratios?: string[];
  maxImages: number; minImages?: number; lastFrame?: boolean; audio?: boolean; audioControl?: boolean;
  price?: VideoPrice; aliases?: string[]; durationsByResolution?: Record<string, number[]>;
};
export type OfficialVideoProtocol =
  | "kling-video" | "minimax-video" | "vidu-video" | "pixverse-video"
  | "wan-video" | "hunyuan-video" | "jimeng-video"
  | "runway-video" | "luma-video" | "pika-video" | "ltx-video"
  | "grok-video" | "vertex-veo";
export type VideoService = {
  protocol: OfficialVideoProtocol; name: string; baseUrl: string; origins?: string[]; keyHint?: string; docs: string;
  models: VideoModel[];
};
