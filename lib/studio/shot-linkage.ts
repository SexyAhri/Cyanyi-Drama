import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { parseAssetVisualProfile } from "@/lib/assets/visual-profile";
import { markAssetDependentPanelsStale, protectedStatus, selectedOutputs } from "@/lib/media/asset-dependencies";
import { archiveStoryboard } from "@/lib/novel/storyboard-history";
import { resolveShotProps } from "@/lib/production/shot-asset-links";
import { buildSceneReferenceSlots } from "@/lib/production/story-scene-references";
import { bindRegistry, readBindings, readContext, shotUses, type VisualLink } from "@/lib/production/visual-bindings";
import { prisma } from "@/lib/server/prisma";
import { checkShot, type CheckPanel } from "./linkage-checks";
import { canApply, inScope, type LinkagePreview, type LinkageRow, type LinkageTarget } from "./shot-linkage-contract";

type Owner = { userId: string; projectId: string };
export const linkageTarget = z.object({ kind: z.enum(["character", "location", "prop"]), assetId: z.string().min(1) }).strict();
export const linkageAction = z.object({
  director: z.literal(true).optional(), target: linkageTarget.optional(), mode: z.enum(["repair", "sync"]),
  revision: z.string().length(64), scope: z.enum(["shot", "scene", "episode", "series"]),
  anchor: z.string().min(1), ids: z.array(z.string().min(1)).min(1),
}).strict();
export class LinkageError extends Error {
  constructor(message: string, readonly status = 409) { super(message); }
}
const conflict = () => new LinkageError("镜头、资产或任务状态已有变化，请刷新预览后重新选择。");
const active = ["queued", "running", "paused", "canceling", "processing"];
const assets = { orderBy: { id: "asc" }, select: { id: true, name: true, visualProfileJson: true } } as const;
const tasks = { where: { status: { in: active } }, orderBy: { id: "asc" },
  select: { id: true, episodeId: true, targetId: true } } as const;
const panelSelect = {
  id: true, updatedAt: true, panelIndex: true, sceneNumber: true, status: true,
  clipId: true, clip: { select: { clipIndex: true, propsJson: true, screenplay: true } },
  imagePrompt: true, videoPrompt: true, firstLastFramePrompt: true, description: true, cameraMove: true,
  imagePromptDesignJson: true, videoPromptDesignJson: true, firstLastFramePromptDesignJson: true,
  startStateJson: true, endStateJson: true, worldContextJson: true, motionBeatsJson: true,
  charactersJson: true, locationName: true, propsJson: true, speakingCharacter: true,
  lipSyncText: true, subtitleText: true, voiceoverText: true, imageAssetId: true, videoAssetId: true, lipSyncAssetId: true,
  videoSegments: { orderBy: { segmentIndex: "asc" }, select: { videoAssetId: true } },
  voiceLines: { orderBy: { lineIndex: "asc" }, select: { speaker: true, content: true, delivery: true, audioAssetId: true } },
} satisfies Prisma.StoryboardPanelSelect;
type Panel = Prisma.StoryboardPanelGetPayload<{ select: typeof panelSelect }>;

// Extract complete clauses so a long reference sheet cannot drown out timed movement.
function firstFact(text: string, limit: number) {
  const parts = text.split(/[，。；、,;\n]/u).map(value => value.trim()).filter(Boolean);
  const kept: string[] = [];
  for (const part of parts) {
    if (kept.join("，").length + part.length > limit) break;
    kept.push(part);
  }
  return kept.join("，") || (text.length <= limit * 2 ? text : "");
}

function cue(kind: VisualLink["kind"], item: { id: string; name: string; visualProfileJson: string | null }): VisualLink {
  const { id, name } = item;
  const spec = parseAssetVisualProfile(readContext(item.visualProfileJson))?.spec;
  if (!spec) return { id, kind, name };
  // A turntable pose and studio backdrop belong on the asset sheet, never in the shot.
  const details = [...new Set([firstFact(spec.visualIdentity, 36), firstFact(spec.shapeAndStructure, 18),
    firstFact(spec.surfaceAndStyling, 22), firstFact(spec.colorPalette, 22),
    kind === "location" ? firstFact(spec.lightingAndPresentation, 22) : "",
    firstFact(spec.signatureDetails[0] ?? "", 24),
  ].flatMap(value => value.split("，")).filter(Boolean))];
  return { id, kind, name, ...(details.length && { cue: name + "：" + details.join("，") }) };
}

function array(value: string | null | undefined): unknown[] {
  try {
    const parsed = value && JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch { return []; }
}
const names = (value?: string | null) => array(value).filter((name): name is string => typeof name === "string");

function actionText(panel: Panel) {
  const start = readContext(panel.startStateJson);
  const beats = array(panel.motionBeatsJson).flatMap(beat =>
    beat && typeof beat === "object" && "action" in beat ? [beat.action, "camera" in beat && beat.camera] : []);
  const text = [panel.description, panel.cameraMove, start.body, start.hands, start.props, ...beats]
    .filter(item => typeof item === "string").join("\n");
  return panel.locationName ? text.replaceAll(panel.locationName, " ") : text;
}

function sceneTime(panel: Panel) {
  const scenes = readContext(panel.clip?.screenplay).scenes;
  if (!Array.isArray(scenes)) return "";
  const time = (scenes[panel.sceneNumber ?? 0] ?? scenes[0])?.heading?.time;
  return typeof time === "string" ? time : "";
}

function plannedLinks(panel: Panel, registry: VisualLink[], target?: VisualLink) {
  const context = readContext(panel.worldContextJson);
  const prior = readBindings(context);
  const previous = names(panel.propsJson);
  const characters = names(panel.charactersJson);
  const sceneProps = names(panel.clip?.propsJson);
  const text = actionText(panel);
  const propNames = registry.filter(item => item.kind === "prop").map(item => item.name);
  const matched = resolveShotProps({ names: propNames, sceneProps, text, explicit: prior.explicitProps });
  // Legacy editors did not distinguish manual selections. Remove only provable
  // single-character collisions in auto-built shots. Never broaden an explicit list.
  const automatic = context.source === "story-package" || !!context.shotIntent || Array.isArray(context.dialogueLedger);
  const removed = previous.filter(name => automatic && !prior.explicitProps && propNames.includes(name) &&
    /^\p{Script=Han}$/u.test(name) && text.includes(name) && !matched.includes(name) &&
    (!target || (target.kind === "prop" && target.name === name)));
  const added = prior.explicitProps ? [] : matched.filter(name => !previous.includes(name) &&
    (!target || (target.kind === "prop" && target.name === name)));
  const props = [...previous.filter(name => !removed.includes(name)), ...added];
  const shot = { characters, locationName: panel.locationName, props };
  const profiles = registry.filter(asset => shotUses(shot, asset));
  const relevant = !target || shotUses(shot, target) || removed.includes(target.name) ||
    prior.links.some(link => link.id === target.id && link.kind === target.kind);
  const links = bindRegistry(shot, registry, prior.links);
  const next = links.map(link => (!target || target.id === link.id && target.kind === link.kind)
    ? profiles.find(profile => profile.id === link.id && profile.kind === link.kind)! : link);
  const cues = next.flatMap((link, i) => link.cue !== links[i].cue || prior.pending?.includes(link.id) &&
    (!target || link.id === target.id) ? [{ name: link.name, before: links[i].cue ?? "", after: link.cue ?? "" }] : []);
  const missing = prior.links.filter(old => !registry.some(asset => asset.id === old.id &&
    asset.kind === old.kind && asset.name === old.name));
  const invalid = missing.length > 0;
  function update(sync: boolean) {
    const world = { ...context };
    if (added.length || removed.length) {
      const slots = buildSceneReferenceSlots({ characters, props, location: panel.locationName ?? "" }).filter(slot => slot.name);
      world.imageReferenceSlots = slots;
      const scopes = Array.isArray(world.referenceScopes) ? world.referenceScopes : [];
      world.referenceScopes = slots.map(slot => scopes.find(scope => scope?.assetName === slot.name) ??
        { assetName: slot.name, inherit: ["已确认的资产外观设定"], exclude: ["参考图中的临时姿态和动作"] });
    }
    const pending = prior.pending?.filter(id => links.some(link => link.id === id) && (!sync || (target && target.id !== id)));
    world.assetBindings = { ...prior, links: sync ? next : links, pending: pending?.length ? pending : undefined };
    return { worldContextJson: JSON.stringify(world), ...(added.length || removed.length ? { propsJson: JSON.stringify(props) } : {}) };
  }
  const edited = registry.filter(asset => asset.kind === "prop" && (removed.includes(asset.name) || added.includes(asset.name)));
  const affected = (sync: boolean) => [...new Set([...edited, ...(sync ? next.filter((link, i) =>
    link.cue !== links[i].cue || prior.pending?.includes(link.id) && (!target || link.id === target.id)) : [])])]
    .map(asset => ({ kind: asset.kind, name: asset.name, assetId: asset.id, fields: ["shot_linkage"] }));
  return { prior, profiles, added, removed, relevant, cues, update, affected, invalid, automatic };
}

async function inspect(tx: Prisma.TransactionClient, owner: Owner, filter?: LinkageTarget) {
  const project = await tx.project.findFirst({
    where: { id: owner.projectId, userId: owner.userId }, select: {
      characters: assets, locations: assets, props: assets, workflowRuns: tasks, mediaTasks: tasks,
      episodes: { orderBy: { episodeNumber: "asc" }, select: {
        id: true, episodeNumber: true, storyboard: { select: {
          id: true, version: true, status: true, panels: { orderBy: { panelIndex: "asc" }, select: panelSelect },
        } },
      } },
    },
  });
  if (!project) throw new LinkageError("项目不存在。", 404);
  const registry = [...project.characters.map(item => cue("character", item)),
    ...project.locations.map(item => cue("location", item)), ...project.props.map(item => cue("prop", item))];
  const target = filter && registry.find(item => item.id === filter.assetId && item.kind === filter.kind);
  if (filter && !target) throw new LinkageError("资产已变更，请重新选择。", 404);
  const revision = createHash("sha256").update(JSON.stringify([target?.kind, target?.id, project])).digest("hex");
  const rows: LinkageRow[] = [];
  const changes = new Map<string, { boardId: string; version: number; updatedAt: Date;
    affected: ReturnType<typeof plannedLinks>["affected"];
    update: ReturnType<typeof plannedLinks>["update"] }>();
  let previous: CheckPanel | undefined;
  for (const episode of project.episodes) {
    const board = episode.storyboard;
    if (!board) { previous = undefined; continue; }
    const busy = [...project.workflowRuns, ...project.mediaTasks].some(task => !task.episodeId || task.episodeId === episode.id);
    for (const panel of board.panels) {
      const item = plannedLinks(panel, registry, target);
      if (!item.relevant) continue;
      const { prior, profiles, added, removed, cues } = item;
      const media = selectedOutputs(panel).length;
      const manual = prior.manual || panel.imagePromptDesignJson || panel.videoPromptDesignJson ||
        panel.firstLastFramePromptDesignJson || !item.automatic && !prior.links.length;
      const protectedDraft = protectedStatus(board.status) || protectedStatus(panel.status);
      const blocked = protectedDraft ? "已核准或锁定" : busy ? "任务进行中" : item.invalid ? "资产身份已变化，请重新选择"
        : manual ? "保留人工编辑稿" : panel.status === "stale" && !media && !prior.pending?.length ? "请先复核上游改动" : undefined;
      const current = { ...panel, episodeId: episode.id, time: sceneTime(panel), profiles };
      const issues: LinkageRow["issues"] = target ? [] : checkShot(current, previous);
      previous = current;
      if (added.length) issues.unshift({ area: "props", message: "动作涉及未关联道具 · " + added.join("、"), review: true });
      if (removed.length) issues.unshift({ area: "props", message: "疑似误关联 · " + removed.join("、"), review: true });
      if (item.invalid) issues.push({ area: "source", message: "关联资产已更名、删除或重新创建", review: false });
      if (cues.some(cue => cue.before) || (prior.pending?.length && cues.length))
        issues.push({ area: "source", message: "设定变化待核对 · " + cues.map(cue => cue.name).join("、"), review: false });
      if (panel.status === "stale") issues.push({ area: "source", review: true,
        message: media ? "已选素材可能沿用旧设定，请复核" : "上游内容已变动，请核对分镜" });
      rows.push({ id: panel.id, episodeId: episode.id, episode: episode.episodeNumber, scene: (panel.clip?.clipIndex ?? panel.sceneNumber ?? 0) + 1,
        sceneId: panel.clipId || String(panel.sceneNumber ?? panel.id), shot: panel.panelIndex + 1,
        description: panel.description?.slice(0, 100) ?? "", added, removed, cues, blocked, media, issues });
      changes.set(panel.id, { boardId: board.id, version: board.version, updatedAt: panel.updatedAt, affected: item.affected, update: item.update });
    }
  }
  return { preview: { revision, rows }, changes };
}

export async function previewLinkage(owner: Owner, target?: LinkageTarget): Promise<LinkagePreview> {
  return (await inspect(prisma, owner, target)).preview;
}

export async function applyLinkage(owner: Owner, action: z.infer<typeof linkageAction>) {
  return prisma.$transaction(async tx => {
    const { preview, changes } = await inspect(tx, owner, action.target);
    if (action.revision !== preview.revision) throw conflict();
    const anchor = preview.rows.find(row => row.id === action.anchor);
    const wanted = new Set(action.ids);
    const rows = preview.rows.filter(row => wanted.has(row.id));
    if (!anchor || !rows.length || rows.length !== action.ids.length ||
      rows.some(row => !inScope(row, anchor, action.scope) || !canApply(row, action.mode))) throw conflict();
    const archived = new Set<string>();
    const adopted = rows.filter(row => row.media > 0);
    for (const row of rows) {
      const change = changes.get(row.id)!;
      const { boardId, version, updatedAt } = change;
      if (!archived.has(boardId)) {
        const scope = { ...owner, episodeId: row.episodeId };
        const lock = await tx.storyboard.updateMany({ where: { id: boardId, episodeId: row.episodeId,
          projectId: owner.projectId, project: { userId: owner.userId }, version }, data: { version: { increment: 0 } } });
        if (!lock.count) throw conflict();
        await archiveStoryboard(tx, scope);
        await tx.storyboard.update({ where: { id: boardId }, data: { version: { increment: 1 } } });
        archived.add(boardId);
      }
      const result = await tx.storyboardPanel.updateMany({ where: { id: row.id, storyboardId: boardId, updatedAt },
        data: { ...change.update(action.mode === "sync"), ...(row.media > 0 && { status: "stale" }) } });
      if (!result.count) throw conflict();
    }
    if (adopted.length) await markAssetDependentPanelsStale(tx, {
      ...owner, assets: [], panelChanges: new Map(adopted.map(row =>
        [row.id, changes.get(row.id)!.affected(action.mode === "sync")])),
    });
    return { changed: rows.length, episodes: archived.size };
  }, { timeout: 30_000, isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}
