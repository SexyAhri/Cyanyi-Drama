import type { ProductionReadiness } from "@/lib/studio/production-readiness";
import type { MediaTask } from "@/lib/media/task-contract";
import type {
  NovelCharacterRecord,
  NovelLocationRecord,
  StoryboardPanelRecord,
  StoryboardRecord,
} from "@/lib/novel/domain-types";
import type { StoryboardContinuityIssue } from "@/lib/novel/continuity-store";
import type {
  EpisodeRecord,
  EpisodeSourceVersionRecord,
  ManuscriptRecord,
  ProjectRecord,
} from "@/lib/projects/types";
import type { StoryPackage } from "@/lib/production/story-package-contract";
import type { StorySetup } from "@/lib/studio/production-input";

export type StudioLocale = "en" | "zh-CN";

export type ProjectListResponse = {
  pagination: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
  projects: ProjectRecord[];
};

export type ProjectWithEpisodes = ProjectRecord & {
  episodes: EpisodeRecord[];
};

export type WorkflowStepSummary = {
  id: string;
  key: string;
  type: string;
  index: number;
  status: string;
  attempt: number;
  maxAttempts: number;
  dependsOn?: string[];
  retryable: boolean;
  error?: Record<string, unknown>;
  startedAt?: string;
  completedAt?: string;
};

export type StudioMediaTask = MediaTask & {
  displayName?: string;
  displayIndex?: number;
  displaySummary?: string;
  studioTarget?:
    | { stage: "assets"; assetId: string }
    | { stage: "shots"; episodeId: string; panelId: string };
};

export type WorkflowRunSummary = {
  storyPackageId?: string;
  storySetup?: StorySetup;
  storyPhaseCount?: number;
  id: string;
  hasFirstEpisodeDraft?: boolean;
  traceId: string;
  spanId: string;
  projectId: string;
  episodeId?: string;
  workflowType: string;
  workflowVersion?: number;
  execution?: "ai" | "local";
  targetType?: string;
  targetId?: string;
  displayName?: string;
  status: string;
  error?: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
  steps: WorkflowStepSummary[];
};

export type WorkspaceSnapshot = {
  readiness?: ProductionReadiness;
  project: ProjectWithEpisodes;
  tasks: StudioMediaTask[];
  workflows: WorkflowRunSummary[];
};

export type StudioModelOption = {
  channelGroup?: import("@/lib/channel-groups/contract").ChannelGroupInfo;
  priceHints?: import("@/lib/model-catalog/quote-hints").ModelQuoteHints;
  priceCapability?: string;
  protocol?: string;
  supportsLastFrame?: boolean;
  minReferenceImages?: number;
  catalogModelId?: string | null;
  catalogModel?: { name: string; key: string; enabled: boolean } | null;
  id: string;
  providerKey?: string;
  channelId: string;
  channelName: string;
  modelId: string;
  name: string;
  type: string;
  modalities: string[];
  maxDurationSeconds?: number;
  minDurationSeconds?: number;
  durationOptions?: number[];
  requiresReference?: boolean;
  maxReferenceImages?: number;
};

export type ProductionClipRecord = {
  id: string;
  projectId: string;
  episodeId: string;
  clipIndex: number;
  summary: string;
  content: string;
  startText: string | null;
  endText: string | null;
  screenplay: string | null;
  characters: string[];
  locations: string[];
  props: string[];
  shotCount: number | null;
  storyboardPanels?: { id: string; panelIndex: number }[];
  status: string;
  createdAt: string;
  updatedAt: string;
};

export type ProductionPropRecord = {
  id: string;
  projectId: string;
  name: string;
  summary: string | null;
  metadata: Record<string, unknown>;
  visualProfile?: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
};

export type ProductionData = {
  audioTracks: EpisodeAudioTrackRecord[];
  clips: ProductionClipRecord[];
  editorProject: EditorProjectRecord | null;
  props: ProductionPropRecord[];
  voiceLines: VoiceLineRecord[];
};

export type VoicePresetRecord = {
  id: string;
  userId: string;
  projectId: string | null;
  name: string;
  providerVoiceId: string | null;
  language: string | null;
  gender: string | null;
  description: string | null;
  sampleAssetId: string | null;
  createdAt: string;
  updatedAt: string;
};

export type VoiceLineRecord = {
  id: string;
  episodeId: string;
  lineIndex: number;
  speaker: string;
  content: string;
  voicePresetId: string | null;
  audioAssetId: string | null;
  voiceProfilePrompt: string | null;
  emotionPrompt: string | null;
  emotionStrength: number | null;
  optimizeInstructions: boolean;
  delivery: "dialogue" | "inner_monologue" | "voiceover";
  matchedPanelId: string | null;
  durationSeconds: number | null;
  status: string;
  createdAt: string;
  updatedAt: string;
};

export type EpisodeAudioTrackRecord = {
  id: string;
  episodeId: string;
  trackType: string;
  assetId: string | null;
  startSeconds: number | null;
  endSeconds: number | null;
  volume: number | null;
  metadata: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
};

export type EditorTimelineTrack = {
  id: string;
  panelId?: string;
  clipId: string | null;
  shotIndex: number;
  start: number;
  end: number;
  duration: number;
  type: "image" | "video";
  imageAssetId: string | null;
  videoAssetId: string | null;
  lipSyncAssetId: string | null;
  sourceStart?: number;
  volume?: number;
  transition?: "cut" | "fade";
  transitionDuration?: number;
  imageFit?: "contain" | "crop";
};

export type EditorTimeline = {
  version: number;
  duration: number;
  tracks: EditorTimelineTrack[];
};

export type EditorSubtitle = {
  id: string;
  index: number;
  start: number;
  end: number;
  speaker: string;
  text: string;
};

export type EditorProjectRecord = {
  id: string;
  episodeId: string;
  timeline: EditorTimeline;
  subtitles: EditorSubtitle[] | null;
  renderStatus: string;
  renderTaskId: string | null;
  outputAssetId: string | null;
  createdAt: string;
  updatedAt: string;
};

export type EpisodeSplitDraft = {
  number: number;
  title: string;
  summary: string;
  content: string;
  wordCount: number;
  startIndex: number;
  endIndex: number;
};

export type EpisodeSplitResult = {
  workflowId?: string;
  pending?: boolean;
  analysisWorkflowId?: string;
  analysisError?: string;
  method: "markers" | "ai";
  markerType: string | null;
  confidence: "high" | "medium" | "low" | null;
  episodes: EpisodeSplitDraft[];
  persisted: Array<Pick<EpisodeRecord, "id" | "episodeNumber">> | null;
  manuscript: ManuscriptRecord;
};

export type EpisodeSourceListResult = {
  hasProduction?: boolean;
  activeSourceId: string | null;
  activeSourceKind: "original" | "adapted";
  sources: EpisodeSourceVersionRecord[];
  manuscript: ManuscriptRecord | null;
};

export type ProjectMediaAsset = {
  id: string;
  kind: string;
  url: string | null;
  mimeType: string | null;
  metadata: Record<string, unknown>;
  references: Array<{
    entityId: string;
    entityType: string;
    role: string;
  }>;
  sourceTargetId: string | null;
  sourceTargetType: string | null;
  taskStatus: string;
  createdAt: string;
};

export type ProjectAssetCatalog = {
  assets: ProjectMediaAsset[];
  characters: NovelCharacterRecord[];
  locations: NovelLocationRecord[];
  props: ProductionPropRecord[];
};

export type ProductionDepartmentDefinition = {
  id: string;
  agents: string[];
  deliverableTypes: string[];
  requiredGates: string[];
};

export type ProductionApprovalGateRecord = {
  key: string;
  status: string;
  decidedByUserId?: string;
  note?: string;
  decidedAt?: string;
};

export type ProductionDeliverableRecord = {
  id: string;
  projectId: string;
  episodeId?: string;
  scopeType: string;
  scopeId: string;
  department: string;
  deliverableType: string;
  title: string;
  status: string;
  version: number;
  payload: Record<string, unknown>;
  sourceRefs: unknown[];
  promptTrace?: unknown;
  cost: string;
  dependencyHash: string;
  approvedByUserId?: string;
  approvalGates: ProductionApprovalGateRecord[];
  dependencies: Array<{
    id: string;
    title: string;
    status: string;
    requiredVersion: number;
    currentVersion: number;
  }>;
  submittedAt?: string;
  approvedAt?: string;
  lockedAt?: string;
  supersededAt?: string;
  createdAt: string;
  updatedAt: string;
};

export type ProductionDeliverableCatalog = {
  departments: ProductionDepartmentDefinition[];
  deliverables: ProductionDeliverableRecord[];
};

export type StoryPackageGenerationResult = {
  deliverable: Pick<ProductionDeliverableRecord, "id" | "title" | "version" | "status">;
  storyPackage: StoryPackage;
};

export type StudioStoryboardPanel = StoryboardPanelRecord;

export type StudioStoryboardData = {
  storyboard: StoryboardRecord | null;
  continuityIssues: StoryboardContinuityIssue[];
  progress?:
    | import("@/lib/novel/storyboard-progress").StoryboardProgress
    | null;
};

export type StudioStageId =
  | "writing"
  | "assets"
  | "storyboard"
  | "shots"
  | "audio"
  | "delivery";

export type StudioStageStatus =
  | "not_started"
  | "ready"
  | "running"
  | "paused"
  | "completed"
  | "canceled"
  | "failed"
  | "blocked";

export type StudioStageState = {
  id: StudioStageId;
  status: StudioStageStatus;
  completedTasks: number;
  failedTasks: number;
  totalTasks: number;
  workflow?: WorkflowRunSummary;
};

export type StudioSelectionContext = {
  id: string;
  kind:
    | "character"
    | "canvas_node"
    | "clip"
    | "deliverable"
    | "location"
    | "panel"
    | "prop"
    | "timeline_track"
    | "voice_line";
  label: string;
  metadata?: Record<string, boolean | number | string | null>;
};

export type StudioAgentContext = {
  view?: "workflow" | "canvas";
  canvasNodeId?: string;
  episodeId?: string;
  selection?: StudioSelectionContext;
  stageId: StudioStageId;
};

export type StudioBalance = {
  available: string;
  balance: string;
  frozenAmount: string;
  totalSpent: string;
};

export type StudioUsageCost = {
  id: string;
  projectId: string | null;
  apiType: string;
  model: string;
  action: string;
  quantity: number;
  unit: string;
  cost: string;
  sourceType: string | null;
  sourceId: string | null;
  metadata?: string | null;
  createdAt: string;
};

export type StudioUsageCostSummary = {
  total: string;
  quantity: number;
  count: number;
};

export type StudioProjectModelMetric = {
  executionKind: "media" | "workflow" | "conversation";
  channelId: string | null;
  channel: string;
  model: string;
  attempts: number;
  succeeded: number;
  failed: number;
  canceled: number;
  successRate: number | null;
  rateLimited: number;
  durationSamples: number;
  averageDurationMs: number | null;
  recordedCost: string | null;
  cachedRequestsReused: number;
  estimatedCreditSavings: null;
};

export type StudioProjectModelMetrics = {
  since: string;
  until: string;
  windowDays: number;
  sampled: boolean;
  rows: StudioProjectModelMetric[];
};

export type StudioExecutionSpan = {
  spanId: string;
  parentSpanId?: string;
  kind:
    | "workflow_run"
    | "workflow_step"
    | "workflow_attempt"
    | "workflow_request"
    | "workflow_artifact"
    | "prompt"
    | "media_task";
  name: string;
  status: string;
  startedAt: string;
  completedAt?: string;
  attributes: Record<string, unknown>;
};

export type StudioExecutionTrace = {
  traceId: string;
  rootSpanId?: string;
  spans: StudioExecutionSpan[];
  events: Array<{
    source: "media_task" | "workflow";
    id: string;
    spanId: string;
    type: string;
    status?: string;
    executionPhase?: string;
    artifactType?: string;
    artifactRefId?: string;
    message?: string;
    createdAt: string;
  }>;
};
