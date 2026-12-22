import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { downstreamLabels } from "@/lib/episodes/adaptation";
import { StoryPackageSchema } from "@/lib/production/story-package-contract";
import { prisma } from "@/lib/server/prisma";
import { ContinuityError, type MemoryCategory, type MemoryEntry } from "./director-continuity-contract";

export type ContinuityOwner = { userId: string; projectId: string };
const adopted = z.object({
  packageFormat: z.literal("cyanyi-story-package-v1"),
  adoption: z.object({ episodeIds: z.array(z.string()) }),
  setup: z.object({
    pacing: z.string().optional(), tone: z.array(z.string()).optional(),
    pointOfView: z.string().optional(), creativeNotes: z.string().optional(),
  }).nullish(),
  storyPackage: StoryPackageSchema.pick({
    characters: true, props: true, episodeOutlines: true, foreshadowing: true, creativeProhibitions: true,
    locations: true,
  }),
});
export function continuityHash(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}
export const doctorTrace = z.object({ source: z.literal("director-continuity"), parentId: z.string() });

export async function readContinuityProject(owner: ContinuityOwner, db: Prisma.TransactionClient = prisma) {
  const project = await db.project.findFirst({
    where: { userId: owner.userId, id: owner.projectId },
    select: {
      config: { select: { artStyle: true, visualEra: true, visualEraCustom: true, videoRatio: true, episodeTargetDurationSeconds: true } },
      characters: { select: { name: true, introduction: true, appearances: {
        where: { selected: true }, select: { description: true }, orderBy: { appearanceIndex: "asc" }, take: 1,
      } }, orderBy: { name: "asc" } },
      props: { select: { name: true, summary: true }, orderBy: { name: "asc" } },
      locations: { select: { name: true, summary: true }, orderBy: { name: "asc" } },
      episodes: {
        orderBy: { episodeNumber: "asc" },
        select: {
          id: true, name: true, description: true, episodeNumber: true, novelText: true,
          activeSourceId: true, activeSourceKind: true,
          storyboard: { select: { id: true } }, editorProject: { select: { id: true } },
          _count: { select: {
            clips: true, shots: true, voiceLines: true, audioTracks: true, mediaTasks: true,
            assetReferences: true, productionDeliverables: true,
          } },
        },
      },
      productionDeliverables: {
        where: { userId: owner.userId, deliverableType: "story_bible", scopeType: "project",
          status: { in: ["approved", "locked"] }, supersededAt: null, payload: { path: ["packageFormat"], equals: "cyanyi-story-package-v1" } },
        orderBy: { version: "desc" }, take: 1, select: { payload: true, version: true, id: true },
      },
    },
  });
  if (!project) throw new ContinuityError("项目不存在。", 404);
  return project;
}
type Project = Awaited<ReturnType<typeof readContinuityProject>>;

const scriptSignals: [MemoryCategory, RegExp][] = [
  ["timeline", /次日|翌日|清晨|黄昏|傍晚|夜晚|当晚|次年|年后|天后|月后|次晨|翌晨|next day|years later|nightfall/i],
  ["characters", /死亡|去世|死去|身亡|受伤|伤口|昏迷|苏醒|康复|身份|真名|died|wounded|identity/i],
  ["relationships", /背叛|结盟|成亲|绝交|离婚|爱上|兄妹|父子|得知|认出|betray|married|learned/i],
  ["props", /递给|交给|取出|收起|捡起|扔掉|销毁|砸碎|拿走|handed|picked up|destroyed/i],
  ["clues", /线索|伏笔|秘密|真相|揭开|谜底|原来|secret|revealed/i],
  ["visuals", /换上|换下|身着|披上|穿着|身穿|脱下|wearing|dressed/i],
];
export function projectMemories(project: Project): MemoryEntry[] {
  const entries: MemoryEntry[] = [];
  const plan = project.productionDeliverables[0];
  const parsed = adopted.safeParse(plan?.payload);
  function add(category: MemoryCategory, origin: MemoryEntry["origin"], parts: (string | undefined | null)[], episode?: number, line?: number) {
    const text = parts.filter(Boolean).join(" · ").slice(0, 360);
    if (text) entries.push({ category, origin, text, episode, line, version: origin === "plan" ? plan?.version : undefined });
  }
  for (const row of project.episodes) {
    if (!row.novelText?.trim()) continue;
    const lines = row.novelText.split("\n").map(line => line.trim());
    const last = lines.findLastIndex(Boolean);
    add("timeline", "script", [row.name, lines[last].slice(-260)], row.episodeNumber, last + 1);
    for (const [category, pattern] of scriptSignals) {
      // Preserve more than the final handoff or reversal, without sending entire scripts to chat.
      let kept = 0;
      for (let index = last; index >= 0 && kept < 4; index--) {
        if (category === "timeline" && index === last) continue;
        const match = lines[index].search(pattern);
        if (match < 0) continue;
        const start = Math.max(0, match - 90);
        add(category, "script", [lines[index].slice(start, start + 240)], row.episodeNumber, index + 1);
        kept++;
      }
    }
  }
  if (parsed.success) {
    const { setup, storyPackage: story, adoption } = parsed.data;
    const linked = new Set(project.episodes.filter(row => adoption.episodeIds.includes(row.id)).map(row => row.episodeNumber));
    for (const item of story.characters) {
      add("characters", "plan", [item.name, item.role, item.motivation, item.arc]);
      add("relationships", "plan", [item.name, item.relationships]);
      add("visuals", "plan", [item.name, item.ageAndAppearance, item.signatureDetail]);
    }
    for (const item of story.props) add("props", "plan", [item.name, item.storyFunction, item.appearance, item.limits]);
    for (const item of story.locations) add("visuals", "plan", [item.name, item.spatialRules, item.atmosphere]);
    for (const item of story.foreshadowing) add("clues", "plan", [item.clue, item.introducedAt, item.payoffAt, item.payoff]);
    for (const item of story.episodeOutlines) {
      if (!linked.has(item.episodeNumber)) continue;
      add("timeline", "plan", [item.title, item.summary, item.endingHook], item.episodeNumber);
      add("clues", "plan", [item.plantedClue, item.payoff], item.episodeNumber);
    }
    add("preferences", "plan", [setup?.pacing, ...setup?.tone ?? [], setup?.pointOfView, setup?.creativeNotes]);
    for (const rule of story.creativeProhibitions) add("preferences", "plan", [rule]);
  }
  for (const cast of project.characters) {
    add("characters", "asset", [cast.name, cast.introduction]);
    if (cast.appearances[0]?.description) add("visuals", "asset", [cast.name, cast.appearances[0].description]);
  }
  for (const prop of project.props) add("props", "asset", [prop.name, prop.summary]);
  for (const place of project.locations) add("visuals", "asset", [place.name, place.summary]);
  const config = project.config;
  if (config) add("preferences", "config", [config.artStyle, config.visualEraCustom || config.visualEra,
    config.videoRatio, config.episodeTargetDurationSeconds + "s"]);
  return entries;
}

export function relevantMemory(entries: MemoryEntry[], request: string, limit: number, episode?: number) {
  const target = new Set(Array.from(request.matchAll(/(?:第\s*|episode\s*)(\d+)/gi), m => Number(m[1])));
  const themes: Record<MemoryCategory, RegExp> = {
    characters: /角色|人物|伤势|身份|character/i, relationships: /关系|知道|认出|relationship/i,
    timeline: /时间|大纲|进度|timeline|outline/i, props: /道具|物件|prop/i, clues: /伏笔|线索|回收|悬念|clue|payoff/i,
    visuals: /外观|画面|服装|造型|visual/i, preferences: /偏好|要求|风格|节奏|style|preference/i,
  };
  const named = entries.flatMap(entry => {
    const name = entry.text.split(" · ")[0];
    return entry.origin !== "script" && name.length >= 2 && request.includes(name) ? [name] : [];
  });
  const scored = entries.map(entry => {
    const name = entry.text.split(" · ")[0];
    const score = (request.includes(name) ? 50 : named.some(key => entry.text.includes(key)) ? 40 : 0)
      + (entry.episode && target.has(entry.episode) ? 30 : 0)
      + (themes[entry.category].test(request) ? 15 : 0) + (entry.episode && entry.episode === episode ? 3 : 0)
      + (entry.origin === "script" ? 2 : 0);
    return { entry, score };
  }).sort((a, b) => b.score - a.score || (b.entry.episode ?? 0) - (a.entry.episode ?? 0));
  const selected: MemoryEntry[] = [];
  let size = 2;
  for (const { entry } of scored) {
    const length = JSON.stringify(entry).length + 1;
    if (size + length > limit) continue;
    selected.push(entry);
    size += length;
  }
  return selected;
}

export async function loadDirectorMemory(input: ContinuityOwner & { request: string; episodeId?: string }) {
  const project = await readContinuityProject(input);
  const episode = project.episodes.find(e => e.id === input.episodeId);
  return relevantMemory(projectMemories(project), input.request, 2200, episode?.episodeNumber);
}

export async function continuityOverview(owner: ContinuityOwner, project: Project, writable: boolean) {
  const sources = await prisma.episodeSourceVersion.findMany({
    where: { id: { in: project.episodes.flatMap(row => row.activeSourceId ? [row.activeSourceId] : []) },
      episode: { projectId: owner.projectId, project: { userId: owner.userId } },
      promptTrace: { path: ["source"], equals: "director-continuity" } },
    select: { id: true, episodeId: true },
  });
  return {
    revision: continuityHash(project), writable, memory: projectMemories(project),
    episodes: project.episodes.map(row => ({
      id: row.id, number: row.episodeNumber, name: row.name, hasScript: Boolean(row.novelText?.trim()),
      canUndo: sources.some(s => s.id === row.activeSourceId && s.episodeId === row.id), downstream: downstreamLabels(row),
    })),
  };
}
