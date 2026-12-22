import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/server/prisma";
import { getProductionDepartment } from "./departments";
import { ProductionDeliverableError } from "./deliverables";
import { StoryPackageSchema, type StoryPackage } from "./story-package-contract";
import {
  extensionRangeIssues, type ExtensionAction, type ExtensionDraft, type ExtensionProposal,
  type ExtensionResponse, type ExtensionState,
} from "./story-extension-contract";
import { extensionFingerprint, prepareExtension } from "./story-extension-model";

type Owner = { userId: string; projectId: string };
type Db = Prisma.TransactionClient;
const packageSchema = z.object({
  packageFormat: z.literal("cyanyi-story-package-v1"), storyPackage: StoryPackageSchema,
  adoption: z.object({ episodeIds: z.array(z.string()) }).passthrough(),
  extension: z.object({
    previousId: z.string(), previousStatus: z.enum(["approved", "locked"]), draftId: z.string(),
    addedIds: z.array(z.string()).min(1), target: z.number(), arc: z.string(),
    sourcePackageIds: z.array(z.string()),
  }).optional(),
}).passthrough();
type SavedDraft = Omit<ExtensionDraft, "id" | "createdAt" | "stale"> & { baseline: string };
const json = (data: unknown) => JSON.parse(JSON.stringify(data)) as Prisma.InputJsonValue;
function conflict(message: string): never { throw new ProductionDeliverableError(message, 409); }
const storyScope = (owner: Owner) => ({
  ...owner, scopeType: "project", scopeId: owner.projectId, deliverableType: "story_bible",
  project: { userId: owner.userId },
});

async function activeStory(db: Db, owner: Owner, expected?: string) {
  const row = await db.productionDeliverable.findFirst({
    where: { ...storyScope(owner), status: { in: ["approved", "locked"] }, supersededAt: null,
      payload: { path: ["adoption", "episodeIds"], not: Prisma.AnyNull } },
    orderBy: { version: "desc" },
  });
  if (!row || (expected && row.id !== expected)) return null;
  const payload = packageSchema.safeParse(row.payload);
  if (!payload.success) conflict("现有策划包缺少完整的大纲或采用记录，无法续排。");
  const story = payload.data.storyPackage;
  const planned = story.format.episodeCount;
  const ids = payload.data.adoption.episodeIds;
  const episodes = await db.episode.findMany({
    where: { projectId: owner.projectId, id: { in: ids } }, orderBy: { episodeNumber: "asc" },
    select: { id: true, episodeNumber: true, updatedAt: true, activeSourceId: true },
  });
  const outlines = new Set(story.episodeOutlines.map(ep => ep.episodeNumber));
  if (planned !== episodes.length || story.episodeOutlines.length !== planned ||
      episodes.some((ep, i) => ep.episodeNumber !== i + 1 || !outlines.has(i + 1)))
    conflict("已采用大纲和剧集编号不一致，请先核对缺失的剧集。");
  const baseline = extensionFingerprint({ id: row.id, episodes });
  return { row, planned, payload: payload.data, story, baseline };
}

type Active = NonNullable<Awaited<ReturnType<typeof activeStory>>>;
const draftScope = (owner: Owner, baseId: string) => ({
  ...owner, deliverableType: "story_extension", dependencyHash: baseId,
});

export async function readExtension(owner: Owner): Promise<ExtensionState | null> {
  const base = await activeStory(prisma, owner);
  if (!base) return null;
  const { row, payload, planned, story } = base;
  const [written, drafts, pending, history] = await Promise.all([
    prisma.episode.count({
      where: { projectId: owner.projectId, id: { in: payload.adoption.episodeIds }, novelText: { not: "" } },
    }),
    prisma.productionDeliverable.findMany({
      where: { ...draftScope(owner, row.id), status: "draft" }, orderBy: { updatedAt: "desc" }, take: 12,
      select: { id: true, payload: true, createdAt: true },
    }),
    prisma.productionDeliverable.count({
      where: { ...draftScope(owner, row.id), status: "running" },
    }),
    prisma.$queryRaw<ExtensionState["history"]>(Prisma.sql`
      SELECT id, version, title, status AS state, jsonb_array_length(payload->'adoption'->'episodeIds') AS count
      FROM production_deliverables WHERE user_id = ${owner.userId} AND project_id = ${owner.projectId}
        AND deliverable_type = 'story_bible' AND jsonb_typeof(payload->'adoption'->'episodeIds') = 'array'
      ORDER BY version DESC LIMIT 12`),
  ]);
  const last = story.episodeOutlines.find(ep => ep.episodeNumber === planned)!;
  const extension = payload.extension;
  return {
    baseId: row.id, version: row.version, title: story.title, written, planned, pending: pending > 0,
    latest: last.title + " · " + last.endingHook, history, target: extension?.target,
    drafts: drafts.map(item => {
      const { mode, target, direction, proposal, revision, model, baseline } = item.payload as unknown as SavedDraft;
      return { id: item.id, createdAt: item.createdAt.toISOString(), mode, target, direction, proposal, revision,
        model, stale: base.baseline !== baseline };
    }),
    undo: extension && row.status !== "locked"
      ? { start: planned - extension.addedIds.length + 1, count: extension.addedIds.length } : undefined,
  };
}

function draftRecord(owner: Owner, baseId: string, id: string, status: string, payload: unknown) {
  return {
    ...draftScope(owner, baseId), id, scopeType: "candidate", scopeId: id, department: "development",
    title: "续排候选", status, payload: json(payload),
  };
}

async function checkRange(db: Db, owner: Owner, planned: number, count: number, target: number) {
  if (planned + count > target) conflict("本批范围超出目标总集数。");
  const existing = await db.episode.findFirst({
    where: { projectId: owner.projectId, episodeNumber: { gt: planned, lte: planned + count } },
    select: { episodeNumber: true }, orderBy: { episodeNumber: "asc" },
  });
  if (existing) conflict(`第 ${existing.episodeNumber} 集已经存在，不能覆盖。请核对剧集或缩小范围。`);
}

async function generateDraft(owner: Owner, base: Active, input: Extract<ExtensionAction, { action: "quote" | "generate" }>) {
  await checkRange(prisma, owner, base.planned, input.count, input.target);
  const lastTexts = await prisma.episode.findMany({
    where: { projectId: owner.projectId, id: { in: base.payload.adoption.episodeIds }, novelText: { not: "" } },
    orderBy: { episodeNumber: "desc" }, take: 3, select: { episodeNumber: true, novelText: true },
  });
  const prepared = await prepareExtension(owner, {
    story: base.story, setup: base.payload.setup, previousArc: base.payload.extension?.arc,
    lastTexts: lastTexts.map(ep => ({ number: ep.episodeNumber, ending: ep.novelText?.slice(-2400) })),
  }, input);
  const quote = { ...prepared.quote, key: extensionFingerprint([prepared.quote.key, base.baseline]) };
  if (input.action === "quote") return { quote };
  if (quote.key !== input.quote) conflict("策划、正文、模型或价格已变化，请重新核价。");
  const id = extensionFingerprint([owner.userId, owner.projectId, input.requestId]);
  // Claim the request before contacting the provider. A replay cannot submit a second paid call.
  const claimed = await prisma.productionDeliverable.createMany({
    data: [draftRecord(owner, base.row.id, id, "running", { quote })], skipDuplicates: true,
  });
  if (!claimed.count) {
    const previous = await prisma.productionDeliverable.findFirst({ where: { ...draftScope(owner, input.baseId), id } });
    if (previous?.status === "draft") return { draftId: id };
    conflict("本次请求已受理，请刷新候选或核对任务费用，未重复提交。");
  }
  try {
    const result = await prepared.generate(id);
    const draft: SavedDraft = {
      proposal: result.data, baseline: base.baseline, revision: randomUUID(), model: result.trace.model,
      direction: input.direction, mode: input.mode, target: input.target,
    };
    await prisma.productionDeliverable.update({
      where: { id }, data: { status: "draft", payload: json(draft), promptTrace: json({ quote, model: draft.model }) },
    });
    return { draftId: id };
  } catch (error) {
    await prisma.productionDeliverable.updateMany({ where: { id, status: "running" }, data: { status: "failed" } });
    throw error;
  }
}

export function appendStoryOutlines(story: StoryPackage, proposal: ExtensionProposal, count: number): StoryPackage {
  const added = proposal.episodeOutlines.slice(0, count);
  const first = added[0], last = added[count - 1];
  return {
    ...story, format: { ...story.format, episodeCount: last.episodeNumber },
    episodeOutlines: [...story.episodeOutlines, ...added.map(({ episodeNumber, title, summary, endingHook, plantedClue, payoff }) =>
      ({ episodeNumber, title, summary, endingHook, plantedClue, payoff }))],
    hooks: [...story.hooks, ...added.map(({ episodeNumber, endingHook, questionRaised, promisedPayoff }) =>
      ({ episodeNumber, hook: endingHook, questionRaised, promisedPayoff }))],
    volumes: [...story.volumes, {
      volume: Math.max(...story.volumes.map(v => v.volume)) + 1,
      title: first.title, episodeRange: first.episodeNumber + "-" + last.episodeNumber,
      phaseGoal: first.questionRaised, informationRelease: last.payoff, distinctiveness: first.plantedClue,
      synopsis: added.map(ep => ep.summary).join(" "), climax: last.summary, endingHook: last.endingHook,
    }],
  };
}

async function editDraft(db: Db, owner: Owner, base: Active, input: Extract<ExtensionAction, { action: "save" | "append" }>) {
  const row = await db.productionDeliverable.findFirst({
    where: { ...draftScope(owner, base.row.id), id: input.draftId, status: "draft" },
  });
  if (!row) conflict("候选已采用或不属于当前策划。");
  const draft = row.payload as unknown as SavedDraft;
  if (draft.revision !== input.revision) conflict("候选已更新，请重新载入再修改。");
  if (base.baseline !== draft.baseline) conflict("正文或剧集已变更，请基于最新内容重新试排。");
  const issues = extensionRangeIssues(input.proposal, base.planned + 1, draft.proposal.episodeOutlines.length);
  if (issues.length) conflict(issues[0].message);
  const nextDraft = { ...draft, proposal: input.proposal, revision: randomUUID() };
  if (input.action === "save") {
    await db.productionDeliverable.update({ where: { id: row.id }, data: { payload: json(nextDraft) } });
    return row.id;
  }
  if (input.count > input.proposal.episodeOutlines.length) conflict("采用集数超出候选范围。");
  await checkRange(db, owner, base.planned, input.count, draft.target);
  const added = input.proposal.episodeOutlines.slice(0, input.count).map(ep => ({
    projectId: owner.projectId, id: randomUUID(), episodeNumber: ep.episodeNumber, name: ep.title, description: ep.summary,
  }));
  const addedIds = added.map(ep => ep.id);
  const now = new Date();
  const nextId = randomUUID();
  const { _max } = await db.productionDeliverable.aggregate({ where: storyScope(owner), _max: { version: true } });
  const original = (base.row.payload as { storyPackage: unknown }).storyPackage as StoryPackage;
  const storyPackage = appendStoryOutlines(original, input.proposal, input.count);
  // The original setup editor only accepts 1–100 episodes. Longer series use the adopted package count.
  const setup = base.payload.setup && typeof base.payload.setup === "object" && storyPackage.format.episodeCount <= 100
    ? { ...base.payload.setup, episodeCount: storyPackage.format.episodeCount } : base.payload.setup;
  const adoption = { ...base.payload.adoption, adoptedAt: now.toISOString(),
    episodeIds: [...base.payload.adoption.episodeIds, ...addedIds] };
  const extension = {
    previousId: base.row.id, previousStatus: base.row.status, addedIds, draftId: row.id,
    sourcePackageIds: [...(base.payload.extension?.sourcePackageIds ?? []), base.row.id],
    target: draft.target, arc: input.proposal.arc, continuity: input.proposal.continuity, mode: draft.mode,
  };
  await db.episode.createMany({ data: added.map(ep => ({ ...ep, createdAt: now, updatedAt: now })) });
  await db.productionDeliverable.update({
    where: { id: base.row.id }, data: { status: "superseded", supersededAt: now },
  });
  await db.productionDeliverable.update({
    where: { id: row.id }, data: { status: "approved", approvedAt: now, approvedByUserId: owner.userId,
      payload: json({ ...nextDraft, resultId: nextId, addedIds }) },
  });
  await db.productionDeliverable.create({
    data: {
      ...owner, scopeType: "project", scopeId: owner.projectId, deliverableType: "story_bible",
      id: nextId, version: (_max.version ?? base.row.version) + 1, title: base.row.title,
      status: "approved", department: "development", approvedAt: now, approvedByUserId: owner.userId,
      dependencyHash: extensionFingerprint([base.row.id, row.id, input.proposal]),
      payload: json({ ...base.payload, setup, adoption, extension, storyPackage }),
      sourceRefs: json([{ type: "story_extension", baseId: base.row.id, draftId: row.id, addedIds }]),
      approvalGates: { create: getProductionDepartment("development")!.requiredGates.map(gateKey => ({
        id: randomUUID(), gateKey, status: "approved", decidedByUserId: owner.userId, decidedAt: now, note: "确认追加分集大纲",
      })) },
    },
  });
  const remaining = input.proposal.episodeOutlines.slice(input.count);
  if (!remaining.length) return;
  const next = await activeStory(db, owner, nextId);
  if (!next) conflict("未找到追加后的策划。");
  const restId = randomUUID();
  await db.productionDeliverable.create({ data: draftRecord(owner, nextId, restId, "draft", {
    ...nextDraft, baseline: next.baseline, proposal: { ...input.proposal, episodeOutlines: remaining },
  }) });
  return restId;
}

async function undo(db: Db, owner: Owner, base: Active) {
  const ext = base.payload.extension;
  if (!ext || base.row.status === "locked") conflict("当前版本不能撤回。");
  const draft = await db.productionDeliverable.findFirst({
    where: { ...draftScope(owner, ext.previousId), id: ext.draftId, status: "approved" },
  });
  const record = draft?.payload as { resultId?: string; addedIds?: string[] } | undefined;
  if (!draft || record?.resultId !== base.row.id || JSON.stringify(record.addedIds) !== JSON.stringify(ext.addedIds))
    conflict("无法核对本次追加的剧集。");
  if (await db.productionDeliverableDependency.count({ where: { dependsOnId: base.row.id } }))
    conflict("已有交付物依赖本版策划，不能撤回。");
  // Only placeholders from this exact adoption can be removed. Protect every cascade relation.
  const removed = await db.episode.deleteMany({
    where: {
      id: { in: ext.addedIds }, projectId: owner.projectId, novelText: null, activeSourceId: null,
      updatedAt: { equals: db.episode.fields.createdAt },
      storyboard: null, canvas: null, editorProject: null,
      clips: { none: {} }, shots: { none: {} }, voiceLines: { none: {} }, audioTracks: { none: {} },
      assetReferences: { none: {} }, mediaTasks: { none: {} }, workflowRuns: { none: {} },
      sourceVersions: { none: {} }, productionDeliverables: { none: {} },
    },
  });
  if (removed.count !== ext.addedIds.length) conflict("新增剧集已有编辑或制作记录，不能撤回，所有剧集均已保留。");
  await db.productionDeliverable.update({
    where: { id: base.row.id }, data: { status: "superseded", supersededAt: new Date() },
  });
  const restored = await db.productionDeliverable.updateMany({
    where: { ...storyScope(owner), id: ext.previousId, status: "superseded" },
    data: { status: ext.previousStatus, supersededAt: null },
  });
  if (!restored.count) conflict("先前策划已变化，无法撤回。");
  await db.productionDeliverable.update({
    where: { id: ext.draftId }, data: { status: "draft", approvedAt: null, approvedByUserId: null,
      payload: json({ ...(draft.payload as object), resultId: undefined, addedIds: undefined, revision: randomUUID() }) },
  });
  return ext.draftId;
}

export async function executeExtension(owner: Owner, input: ExtensionAction): Promise<ExtensionResponse> {
  if (input.action === "quote" || input.action === "generate") {
    const base = await activeStory(prisma, owner, input.baseId);
    if (!base) conflict("已采用策划发生变化，请刷新。");
    const result = await generateDraft(owner, base, input);
    if ("quote" in result) return result;
    return { ...result, state: await readExtension(owner) };
  }
  const draftId = await prisma.$transaction(async db => {
    const base = await activeStory(db, owner, input.baseId);
    if (!base) conflict("已采用策划发生变化，请刷新。");
    return input.action === "undo" ? undo(db, owner, base) : editDraft(db, owner, base, input);
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 15000 });
  return { draftId, state: await readExtension(owner) };
}
