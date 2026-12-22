import { isKnownVideoModel, officialVideoCapabilities } from "@/lib/providers/media/official/catalog";
import type { OfficialVideoProtocol } from "@/lib/providers/media/official/contract";
import type { OpenAiCompatibleMediaTemplate } from "@/lib/providers/openai-compatible-media-template";
import { AGNES_AI_MODELS } from "@/lib/providers/agnes-ai";
import { autoDlModelCapabilities } from "@/lib/providers/media/autodl-comfyui-workflows";
import { bailianDashScopeModelCapabilities } from "@/lib/providers/media/bailian-dashscope-models";

export type ChannelProtocol =
  | OfficialVideoProtocol
  | "openai-compatible"
  | "openai-responses"
  | "anthropic"
  | "google-gemini"
  | "volcengine-ark"
  | "autodl-comfyui"
  | "bailian-dashscope"
  | "elevenlabs";

export type ModelCapability =
  | "text"
  | "image"
  | "video"
  | "audio"
  | "lipsync"
  | "voicedesign";

export type ModelCapabilities = {
  modalities: ModelCapability[];
  supportsToolCalling: boolean;
  supportsStructuredOutputs: boolean;
  supportsReasoning: boolean;
  supportsAsync: boolean;
  supportsReferenceImages: boolean;
  supportsReferenceVideo: boolean;
  supportsReferenceAudio: boolean;
  maxDurationSeconds?: number;
  minDurationSeconds?: number;
  durationOptions?: number[];
  maxReferenceImages?: number;
  mediaTemplate?: OpenAiCompatibleMediaTemplate;
};

// Templates may contain private headers. New provider fields stay server-side by default.
export function publicCapabilities(value: ModelCapabilities): ModelCapabilities {
  return {
    modalities: value.modalities,
    supportsToolCalling: !!value.supportsToolCalling,
    supportsStructuredOutputs: !!value.supportsStructuredOutputs,
    supportsReasoning: !!value.supportsReasoning,
    supportsAsync: !!value.supportsAsync,
    supportsReferenceImages: !!value.supportsReferenceImages,
    supportsReferenceVideo: !!value.supportsReferenceVideo,
    supportsReferenceAudio: !!value.supportsReferenceAudio,
    maxDurationSeconds: typeof value.maxDurationSeconds === "number" ? value.maxDurationSeconds : undefined,
    minDurationSeconds: typeof value.minDurationSeconds === "number" ? value.minDurationSeconds : undefined,
    durationOptions: Array.isArray(value.durationOptions) ? value.durationOptions.filter(Number.isFinite) : undefined,
    maxReferenceImages: typeof value.maxReferenceImages === "number" ? value.maxReferenceImages : undefined,
  };
}

const MODEL_CAPABILITY_KEYWORDS: Record<ModelCapability, RegExp> = {
  text: /(?:^|[/_.:-])(gpt|claude|gemini|gemma|doubao|seed|qwen|deepseek|llama|mistral|ernie|chat|reason|prose|instruct)/i,
  image:
    /(?:image|img|seedream|flux|imagen|dall[-_. ]?e|stable[-_. ]?diffusion|recraft|ideogram|nano[-_. ]?banana)/i,
  video:
    /(?:video|seedance|veo|kling|runway|luma|hailuo|pixverse|wan[-_. ]?video|sora)/i,
  audio: /(?:audio|tts|speech|voice|eleven|fish[-_. ]?speech|cosyvoice|bark)/i,
  lipsync: /(?:lipsync|lip[-_. ]?sync|talking[-_. ]?head)/i,
  voicedesign: /(?:voice[-_. ]?design|voice[-_. ]?clone|custom[-_. ]?voice)/i,
};

export function inferModelCapabilities(
  modelId: string,
  protocol: ChannelProtocol = "openai-compatible",
): ModelCapabilities {
  const normalized = modelId.trim();
  const official = officialVideoCapabilities(protocol, normalized);
  if (official) return official;
  const modalities: ModelCapability[] = (
    Object.keys(MODEL_CAPABILITY_KEYWORDS) as ModelCapability[]
  ).filter((capability) =>
    MODEL_CAPABILITY_KEYWORDS[capability].test(normalized),
  );
  if (protocol === "openai-compatible" && isKnownVideoModel(normalized)) {
    modalities.splice(0, modalities.length, "video");
  }

  if (protocol === "autodl-comfyui") {
    const configured = autoDlModelCapabilities(normalized);
    if (configured) return configured;
  }

  if (protocol === "bailian-dashscope") {
    const configured = bailianDashScopeModelCapabilities(normalized);
    if (configured) return configured;
  }

  if (protocol === "elevenlabs") {
    return {
      modalities: ["audio"],
      supportsToolCalling: false,
      supportsStructuredOutputs: false,
      supportsReasoning: false,
      supportsAsync: false,
      supportsReferenceImages: false,
      supportsReferenceVideo: false,
      supportsReferenceAudio: false,
      ...(/text[-_. ]?to[-_. ]?sound|sound[-_. ]?effect/i.test(normalized)
        ? { maxDurationSeconds: 30 }
        : {}),
    };
  }

  const agnesModel = AGNES_AI_MODELS.find(
    (model) => model.modelId.toLowerCase() === normalized.toLowerCase(),
  );
  if (agnesModel) return agnesModel.capabilities;

  if (protocol === "volcengine-ark") {
    if (/seedream/i.test(normalized)) {
      return {
        modalities: ["image"],
        supportsToolCalling: false,
        supportsStructuredOutputs: false,
        supportsReasoning: false,
        supportsAsync: false,
        supportsReferenceImages: true,
        supportsReferenceVideo: false,
        supportsReferenceAudio: false,
      };
    }
    if (/seedance/i.test(normalized)) {
      return {
        modalities: ["video"],
        supportsToolCalling: false,
        supportsStructuredOutputs: false,
        supportsReasoning: false,
        supportsAsync: true,
        supportsReferenceImages: true,
        supportsReferenceVideo: /2[-_. ]?0/i.test(normalized),
        supportsReferenceAudio: /2[-_. ]?0/i.test(normalized),
        maxDurationSeconds: 15,
        maxReferenceImages: 1,
      };
    }
  }

  // Provider ids such as `gpt-image-2` or `seedream-*` can match a
  // generic text keyword (for example `gpt` or `seed`) as well as a media
  // keyword. Media models must remain in the media selector and must not be
  // routed through the normal conversation model list.
  const mediaModalities = modalities.filter((item) => item !== "text");
  const resolvedModalities: ModelCapability[] =
    mediaModalities.length > 0 ? mediaModalities : ["text"];
  const isMediaOnly = resolvedModalities.some((item) => item !== "text");

  return {
    modalities: resolvedModalities,
    supportsToolCalling: !isMediaOnly,
    supportsStructuredOutputs: false,
    supportsReasoning:
      !isMediaOnly && /reason|thinking|o[1-9]|r[1-9]/i.test(normalized),
    supportsAsync:
      resolvedModalities.includes("video") ||
      resolvedModalities.includes("audio"),
    supportsReferenceImages:
      resolvedModalities.includes("image") ||
      resolvedModalities.includes("video"),
    supportsReferenceVideo: resolvedModalities.includes("video"),
    supportsReferenceAudio:
      resolvedModalities.includes("video") ||
      resolvedModalities.includes("audio"),
    ...(resolvedModalities.includes("video")
      ? { maxDurationSeconds: 10, maxReferenceImages: 1 }
      : {}),
  };
}

export function getPrimaryModelCapability(
  capabilities: ModelCapabilities,
): ModelCapability {
  const mediaCapability = capabilities.modalities.find(
    (capability) => capability !== "text",
  );
  return mediaCapability ?? capabilities.modalities[0] ?? "text";
}

export function supportsStoredStructuredOutputs(capabilitiesJson: string) {
  try {
    const value = JSON.parse(capabilitiesJson) as unknown;
    return (
      !!value &&
      typeof value === "object" &&
      (value as { supportsStructuredOutputs?: unknown })
        .supportsStructuredOutputs === true
    );
  } catch {
    return false;
  }
}
