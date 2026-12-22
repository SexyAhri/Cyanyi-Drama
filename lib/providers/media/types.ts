import type { ChannelProtocol } from "@/lib/agent/provider-types";
import type { ProductionConfigurationSnapshot } from "@/lib/production-configuration/contract";
import type { MediaAsset } from "@/lib/media/task-contract";
import type { MediaTaskExecutionPhase } from "@/lib/media/task-contract";
import type { OpenAiCompatibleMediaTemplate } from "@/lib/providers/openai-compatible-media-template";

export type MediaReferenceImage = {
  url: string;
  assetId?: string;
  storageKey?: string;
  mimeType?: string;
  role?: "reference_image" | "first_frame" | "last_frame";
};

export type MediaReferenceAudio = {
  url: string;
  storageKey?: string;
  mimeType?: string;
};

export type MediaProviderRequest = {
  prompt?: string;
  ratio?: string;
  resolution?: string;
  format?: string;
  style?: string;
  count?: number;
  n?: number;
  quality?: string;
  duration?: string;
  fps?: number;
  seed?: number;
  width?: number;
  height?: number;
  aspectRatio?: string;
  imageDurationSeconds?: number;
  videoMode?: string;
  referenceImages?: MediaReferenceImage[];
  referenceAudios?: MediaReferenceAudio[];
  voice?: string;
  speed?: number;
  input?: string;
  responseFormat?: string;
  emotionPrompt?: string;
  emotionStrength?: number;
  instructions?: string;
  optimizeInstructions?: boolean;
  operation?: string;
  audioAssetId?: string;
  audioMode?: "full" | "ambient_only" | "none";
  productionConfiguration?: ProductionConfigurationSnapshot;
  billingSnapshot?: unknown;
  panelId?: string;
  sourceRevision?: {
    panelId?: string;
    targetType?: string;
    targetId?: string;
    revisionVersion?: number;
    fingerprint: string;
  };
};

export type GenerateProviderMediaInput = {
  protocol: ChannelProtocol;
  providerKey: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  mediaTaskId?: string;
  signal?: AbortSignal;
  onExecutionPhase?: (phase: MediaTaskExecutionPhase) => Promise<void>;
  onProviderTaskId?: (providerTaskId: string) => Promise<void>;
  kind: "image" | "video" | "audio";
  request: MediaProviderRequest;
  mediaTemplate?: OpenAiCompatibleMediaTemplate;
};

export type GenerateProviderLipSyncInput = {
  protocol: ChannelProtocol;
  providerKey: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  videoUrl?: string;
  imageUrl?: string;
  audioUrl: string;
  durationSeconds?: number;
  signal?: AbortSignal;
};

export type MediaProviderAdapter = {
  generate(input: GenerateProviderMediaInput): Promise<MediaAsset[]>;
  resume?(input: GenerateProviderMediaInput, providerTaskId: string): Promise<MediaAsset[]>;
  lipSync?(input: GenerateProviderLipSyncInput): Promise<MediaAsset[]>;
};
