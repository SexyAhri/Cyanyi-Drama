import type { ModelCapabilities } from "@/lib/agent/provider-types";
import { asiaServices } from "./asia-models";
import { cloudServices } from "./cloud-models";
import { westServices } from "./west-models";
import type { OfficialVideoProtocol, VideoModel, VideoService } from "./contract";

const grok: VideoService = {
  protocol: "grok-video", name: "Grok Imagine", baseUrl: "https://api.grok.com/v1",
  docs: "https://docs.grok.com/developers/model-capabilities/video/generation",
  models: ["grok-imagine-video", "grok-imagine-video-1.5", "grok-imagine-video-1.5-lite"].map((id, index) => ({
    id, name: ["Grok Imagine Video", "Grok Imagine Video 1.5", "Grok Imagine Video 1.5 Lite"][index],
    maxImages: [7, 14, 1][index], lastFrame: index === 1, audio: true,
    durations: [8, ...Array.from({ length: 15 }, (_, i) => i + 1).filter(t => t !== 8)],
    resolutions: index === 0 ? ["720p", "480p"] : ["720p", "480p", "1080p"],
    ratios: ["16:9", "9:16", "1:1", "4:3", "3:4", "3:2", "2:3", "21:9", "5:2"],
  })),
};

const vertex: VideoService = {
  protocol: "vertex-veo", name: "Google Cloud Veo",
  baseUrl: "https://us-central1-aiplatform.googleapis.com/v1/projects/PROJECT_ID/locations/us-central1/publishers/google",
  keyHint: "将地址中的 PROJECT_ID 换为项目 ID。填写 OAuth 访问令牌，到期后需更新。",
  docs: "https://docs.cloud.google.com/gemini/platform/models/veo/3-1-generate",
  models: ["veo-3.1-generate-001", "veo-3.1-fast-generate-001", "veo-3.1-lite-generate-001"].map((id, index) => ({
    id, name: ["Veo 3.1", "Veo 3.1 Fast", "Veo 3.1 Lite"][index],
    maxImages: 2, lastFrame: true, audio: true, audioControl: true,
    durations: [8, 4, 6], ratios: ["16:9", "9:16"],
    resolutions: index === 0 ? ["720p", "1080p", "4k"] : ["720p", "1080p"],
    durationsByResolution: { "1080p": [8], "4k": [8] },
  })),
};

// Client-safe catalog. Aliases can identify gateway prices, never a native route.
export const officialVideoServices: VideoService[] = [...asiaServices, ...cloudServices, ...westServices, grok, vertex];

const videoNames = new Set(officialVideoServices.flatMap(service =>
  service.models.flatMap(model => [model.id, ...(model.aliases ?? [])].map(id => id.toLowerCase()))));

/** A compatible gateway may use a known ID without implementing the vendor's native protocol. */
export function isKnownVideoModel(id: string) {
  return videoNames.has(id.toLowerCase());
}

export function officialVideoService(protocol: unknown) {
  return officialVideoServices.find(service => service.protocol === protocol);
}

export function isOfficialVideoProtocol(protocol: unknown): protocol is OfficialVideoProtocol {
  return !!officialVideoService(protocol);
}

export function officialVideoModel(protocol: unknown, model: string): VideoModel | undefined {
  return officialVideoService(protocol)?.models.find(item => item.id === model);
}

export function officialVideoCapabilities(protocol: unknown, model: string): ModelCapabilities | undefined {
  const definition = officialVideoModel(protocol, model);
  if (!definition) return;
  const durationOptions = [...definition.durations].sort((a, b) => a - b);
  return {
    modalities: ["video"], supportsToolCalling: false, supportsStructuredOutputs: false,
    supportsReasoning: false, supportsAsync: true, supportsReferenceVideo: false,
    supportsReferenceAudio: false, supportsReferenceImages: definition.maxImages > 0,
    maxReferenceImages: definition.maxImages, minDurationSeconds: durationOptions[0],
    maxDurationSeconds: durationOptions.at(-1), durationOptions,
  };
}

export function officialEndpointValid(protocol: unknown, baseUrl: string) {
  const service = officialVideoService(protocol);
  if (!service) return false;
  if (protocol === "vertex-veo")
    return /^https:\/\/us-central1-aiplatform\.googleapis\.com\/v1\/projects\/(?:[a-z][a-z0-9-]{4,28}[a-z0-9]|[0-9]{6,20})\/locations\/us-central1\/publishers\/google$/.test(baseUrl);
  if (protocol === "wan-video" && /^https:\/\/[a-z0-9][a-z0-9-]{0,62}\.cn-beijing\.maas\.aliyuncs\.com\/api\/v1$/.test(baseUrl)) return true;
  return service.baseUrl === baseUrl || !!service.origins?.includes(baseUrl);
}

export function officialKeyValid(protocol: unknown, key: string) {
  if (!/^[!-~]+$/.test(key) || key.includes(",") || key.length > 8192) return false;
  if (protocol === "jimeng-video" || (protocol === "kling-video" && key.includes(":"))) return /^[\w=-]+:[^:]+$/.test(key);
  return true;
}
