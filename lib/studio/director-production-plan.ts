import { createHash } from "node:crypto";
import { buildAssetGenerationPrompt } from "@/lib/assets/generation-prompt";
import { characterReference } from "@/lib/assets/character-reference";
import { parseAssetVisualProfile } from "@/lib/assets/visual-profile";
import { getMediaBudgetSummary } from "@/lib/billing/media-budget";
import { getUserBalance } from "@/lib/billing/service";
import { getStoryboard, listNovelCharacters, listNovelLocations } from "@/lib/novel/domain-store";
import type { StoryboardPanelRecord } from "@/lib/novel/domain-types";
import { inspectStructuredScreenplay } from "@/lib/novel/screenplay-state";
import { listProductionProps } from "@/lib/production/domain-store";
import { resolveProductionConfiguration } from "@/lib/production-configuration/store";
import { PROMPT_IDS } from "@/lib/prompts";
import { prisma } from "@/lib/server/prisma";
import { loadProjectMediaDefaults } from "@/lib/settings/runtime-store";
import { productionGoals, type ProductionGoal, type ProductionPlan, type ProductionStep } from "./director-production-contract";
import { productionChoices } from "./director-production-prices";

export type ProductionScope = { userId: string; projectId: string; episodeId: string; goal: ProductionGoal; locale: "en" | "zh" };
export class DirectorPlanError extends Error {
  constructor(message: string, readonly status = 409) { super(message); }
}
export function productionDigest(input: unknown) {
  return createHash("sha256").update(JSON.stringify(input)).digest("hex");
}
type Asset = { targetType: "character" | "location" | "prop"; targetId: string; name: string; prompt: string;
  candidateIds: string[]; selected: boolean; candidate: boolean };
type Task = { id: string; targetId: string | null; status: string; kind: string; progress: number;
  assets: Array<{ id: string }>; batchId: string | null;
  providerTaskId?: string | null; providerExecution?: { submissionStartedAt: Date | null } | null };
const running = ["queued", "running", "canceling"];

async function staleProductionStep({ userId, projectId, goal }: ProductionScope, boardStatus: string | undefined,
  panels: StoryboardPanelRecord[]) {
  if (goal === "script") return;
  if (boardStatus === "stale") return { stage: "board" as const, reviewId: undefined };
  if (goal !== "image" && goal !== "video") return;

  // Even the first reference selection marks a panel stale. Adopting a fresh output
  // does not reset that flag, so check the actual assets still selected for this goal.
  const affected = panels.filter(p => p.status === "stale");
  const images = affected.map(p => ({ stage: "image" as const, reviewId: p.id, id: p.imageAssetId }));
  const videos = goal === "video" ? affected.flatMap(p =>
    [p.videoAssetId, p.lipSyncAssetId, ...p.videoSegments.map(segment => segment.videoAssetId)]
      .map(id => ({ stage: "video" as const, reviewId: p.id, id }))) : [];
  const selected = [...images, ...videos].flatMap(item => item.id ? [{ ...item, id: item.id }] : []);
  if (!selected.length) return;
  const assets = await prisma.mediaAsset.findMany({
    where: { id: { in: [...new Set(selected.map(item => item.id))] }, task: { userId, projectId } },
    select: { id: true, metadataJson: true },
  });
  const fresh = new Set(assets.filter(asset => {
    try { return !JSON.parse(asset.metadataJson || "{}").productionConfigurationStale; }
    catch { return false; }
  }).map(asset => asset.id));
  return selected.find(item => !fresh.has(item.id));
}

async function referencedAssets({ userId, projectId }: ProductionScope, panels: StoryboardPanelRecord[], artStyle?: string) {
  if (!panels.length) return [];
  const [characters, locations, props, selectedProps] = await Promise.all([
    listNovelCharacters(userId, projectId), listNovelLocations(userId, projectId), listProductionProps(userId, projectId),
    prisma.assetReference.findMany({ where: { projectId, project: { userId }, entityType: "prop", role: "selected",
      mediaAsset: { kind: "image", url: { not: null } } }, select: { entityId: true } }),
  ]);
  const names = {
    character: new Set(panels.flatMap(panel => panel.characters).map(name => characterReference(characters ?? [], name)?.name)),
    location: new Set(panels.map(panel => panel.locationName?.trim())),
    prop: new Set(panels.flatMap(panel => panel.props).map(name => name.trim())),
  };
  const assets: Asset[] = [];
  for (const kind of ["character", "location", "prop"] as const) {
    const rows = kind === "character" ? characters : kind === "location" ? locations : props;
    for (const row of rows ?? []) {
      if (!names[kind].has(row.name)) continue;
      const candidates = "appearances" in row ? row.appearances : "images" in row ? row.images : [];
      const selected = kind === "prop" ? selectedProps.some(item => item.entityId === row.id) :
        candidates.some(item => item.imageAssetId && (item.selected || ("selectedImageId" in row && row.selectedImageId === item.id)));
      assets.push({
        targetType: kind, targetId: row.id, name: row.name, selected,
        candidate: candidates.some(item => item.imageAssetId),
        candidateIds: kind === "prop" ? [row.id] : candidates.map(item => item.id),
        prompt: buildAssetGenerationPrompt({ kind, name: row.name, artStyle, visualProfile: parseAssetVisualProfile(row.visualProfile),
          description: "introduction" in row ? row.introduction : row.summary,
          details: "profile" in row ? row.profile : "metadata" in row ? row.metadata : undefined }),
      });
    }
  }
  return assets;
}

export function reviewProductionSteps(input: {
  source: boolean; structured: boolean; panels: StoryboardPanelRecord[]; assets: Asset[]; tasks: Task[]; goal: ProductionGoal;
}) {
  const { panels, assets, tasks, goal } = input;
  const limit = productionGoals.indexOf(goal);
  const steps: ProductionStep[] = [
    { stage: "source", done: input.source },
    { stage: "script", done: input.structured || (limit > 0 && panels.length > 0) },
  ];
  const imageMissing = panels.filter(panel => !panel.imageAssetId);
  if (limit > 0) steps.push({ stage: "board", done: panels.length > 0 });
  const refs = assets.filter(asset => !asset.selected);
  const hasOutput = (id: string, kind: string) => tasks.some(task =>
    task.targetId === id && task.kind === kind && task.status === "succeeded" && task.assets.length);
  const reviewRefs = refs.filter(asset => asset.candidate || asset.candidateIds.some(id => hasOutput(id, "image")));
  const emptyRefs = refs.filter(asset => !reviewRefs.includes(asset));
  if (limit >= 2 && (goal === "assets" || !panels.length || imageMissing.length)) {
    steps.push({ stage: "assets", done: panels.length > 0 && !refs.length, count: assets.length - refs.length,
      total: assets.length, pending: reviewRefs.length, reviewId: reviewRefs[0]?.targetId });
  }
  const emptyPanels = { image: [] as StoryboardPanelRecord[], video: [] as StoryboardPanelRecord[] };
  for (const stage of ["image", "video"] as const) {
    if (productionGoals.indexOf(stage) > limit) continue;
    const missing = stage === "image" ? imageMissing : panels.filter(p => !p.videoAssetId &&
      (!p.videoSegments.length || p.videoSegments.some(segment => !segment.videoAssetId)));
    const pending = missing.filter(p => hasOutput(p.id, stage) ||
      (stage === "video" && p.videoSegments.some(segment => segment.videoAssetId)));
    emptyPanels[stage] = missing.filter(p => !pending.includes(p));
    steps.push({ stage, done: panels.length > 0 && !missing.length, count: panels.length - missing.length,
      total: panels.length, pending: pending.length, reviewId: pending[0]?.id });
  }
  const first = steps.find(step => !step.done);
  const next = first?.stage === "source" ? undefined : first?.stage;
  // A failed target can be retried alone. Never submit a second candidate for an already-produced target.
  const batch = next === "assets" ? emptyRefs.slice(0, 12) : [];
  const shots = next === "image" || next === "video" ? emptyPanels[next].slice(0, 12) : [];
  const affected = new Set([...batch.flatMap(asset => asset.candidateIds), ...shots.map(shot => shot.id)]);
  const relevantTasks = tasks.filter(task => task.targetId && affected.has(task.targetId)
    && task.kind === (next === "video" ? "video" : "image"));
  return { steps, next, refs, batch, shots, relevantTasks };
}

export async function loadDirectorProduction(scope: ProductionScope) {
  const { userId, projectId, episodeId, goal, locale } = scope;
  const episode = await prisma.episode.findFirst({
    where: { id: episodeId, projectId, project: { userId } },
    select: { novelText: true, updatedAt: true, project: { select: { config: true } },
      clips: { orderBy: { clipIndex: "asc" }, select: { screenplay: true, updatedAt: true } } },
  });
  if (!episode) throw new DirectorPlanError(locale === "en" ? "Episode not found." : "未找到本集。", 404);
  const { config } = episode.project;
  const [board, configuration, defaults, workflow, balance, budget] = await Promise.all([
    getStoryboard(userId, projectId, episodeId), resolveProductionConfiguration(userId, { projectId, episodeId }),
    loadProjectMediaDefaults(userId, projectId),
    prisma.workflowRun.findFirst({
      where: { userId, projectId, episodeId, status: { in: [...running, "paused"] } },
      select: { id: true, status: true, workflowType: true, steps: { select: { status: true } } },
      orderBy: { updatedAt: "desc" },
    }),
    getUserBalance(userId),
    getMediaBudgetSummary({ userId, projectId, scope: { type: "project", id: projectId } }),
  ]);
  const director = configuration.agents[PROMPT_IDS.STUDIO_WORKFLOW_AGENT];
  const permissions = director?.contextScopes;
  const media = productionGoals.indexOf(goal) >= 2;
  if (permissions && (!permissions.includes("current_episode") || (media &&
      (!permissions.includes("selected_shot") || !permissions.includes("character_assets")))))
    throw new DirectorPlanError(locale === "en" ? "Director access to this stage is disabled." : "当前导演助手未获此制作阶段的上下文权限。", 403);
  const panels = board?.panels ?? [];
  const assets = media ? await referencedAssets(scope, panels, config?.artStyle) : [];
  const tasks = media ? await prisma.mediaTask.findMany({
    where: { userId, projectId, targetId: { in: [...panels.map(p => p.id), ...assets.flatMap(asset => asset.candidateIds)] },
      kind: { in: ["image", "video"] } },
    orderBy: { id: "asc" }, select: { id: true, targetId: true, kind: true, status: true, progress: true, batchId: true,
      providerTaskId: true, providerExecution: { select: { submissionStartedAt: true } },
      assets: { where: { url: { not: null } }, select: { id: true }, take: 1 } },
  }) : [];
  const source = episode.novelText?.trim() ?? "";
  const structured = episode.clips.length > 0 && episode.clips.every(clip => inspectStructuredScreenplay(clip.screenplay).structured);
  const { steps, next, batch, shots, refs, relevantTasks } = reviewProductionSteps({ source: !!source, structured, panels, assets, tasks, goal });
  const active = relevantTasks.filter(task => running.includes(task.status));
  let activity: ProductionPlan["activity"];
  const allowed = (operation: string) => !director?.disabledOperations?.includes(operation);
  const workflowInPlan = workflow && ["story-to-script", "script-to-storyboard"].includes(workflow.workflowType);
  if (workflow) activity = { type: "workflow", ids: [workflow.id], status: workflow.status,
    canCancel: !!workflowInPlan && allowed("cancel_workflow"),
    canPause: !!workflowInPlan && allowed(workflow.status === "paused" ? "resume_workflow" : "pause_workflow"),
    progress: Math.round(100 * workflow.steps.filter(step => step.status === "succeeded").length / Math.max(1, workflow.steps.length)) };
  else if (active.length) activity = { type: "media", ids: active.map(t => t.id), status: active[0].status,
    canCancel: allowed("cancel_media_task") && active.every(task => task.batchId?.startsWith("director_")), canPause: false,
    progress: Math.round(active.reduce((sum, t) => sum + t.progress, 0) / active.length) };
  const text = next === "script" || next === "board";
  const targets = text ? [episodeId] : [...batch.map(item => item.targetId), ...shots.map(item => item.id)];
  const targetLabels = [...batch.map(a => a.name), ...shots.map(s => String(s.panelIndex + 1))];
  const operation = next === "script" ? "start_script_organization" : "start_storyboard_generation";
  const stale = await staleProductionStep(scope, board?.status, panels);
  const reviewStep = stale && steps.find(step => step.stage === stale.stage);
  if (reviewStep && stale) {
    reviewStep.done = false;
    reviewStep.reviewId = stale.reviewId;
  }
  const unresolved = relevantTasks.some(task => task.status === "failed" &&
    (task.providerTaskId || task.providerExecution?.submissionStartedAt));
  const reviewOnly = unresolved ? "recovery" : text && !allowed(operation) ? "disabled"
    : next === "script" && panels.length ? "alreadyPlanned"
    : stale ? "stale" : undefined;
  const agent = next === "script" ? configuration.agents.production_script_organizer ?? configuration.agents.production_script_organization
    : next === "board" ? configuration.agents.storyboard_director ?? configuration.agents.story_storyboard_planning : undefined;
  const prompts = next === "script" ? [source] : next === "board" ? episode.clips.map(c => c.screenplay ?? "")
    : [...batch.map(asset => asset.prompt), ...shots.map(shot => (next === "video" ? shot.videoPrompt : shot.imagePrompt) || shot.description || " ")];
  const pricing = !activity && !reviewOnly && next && targets.length
    ? await productionChoices({ userId, stage: next, defaults, configuration,
      preferred: text ? config?.analysisModel : next === "assets" ? config?.characterModel : next === "image" ? config?.storyboardModel : config?.videoModel,
      required: agent?.channelId && agent.model ? { channelId: agent.channelId, model: agent.model } : undefined,
      durations: shots.map(p => p.durationSeconds ?? Number.parseFloat(defaults.videoGenerationDuration)), prompts })
    : { choices: [], snapshots: [] };
  const revision = productionDigest([scope, episode.updatedAt, episode.clips, board?.version, board?.status,
    panels.map(panel => [panel.id, panel.updatedAt]), targets, prompts, relevantTasks.map(t => [t.id, t.status]), config?.updatedAt,
    defaults, configuration.sources, next]);
  const plan: ProductionPlan = { episodeId, steps, next, targets, targetLabels, choices: pricing.choices, reviewOnly, revision, activity,
    failedCount: relevantTasks.filter(task => task.status === "failed").length,
    missingAssets: refs.map(asset => asset.name), available: balance.available, budget: budget.remaining };
  return { plan, defaults, batch, shots, boardStatus: board?.status, snapshots: pricing.snapshots };
}
