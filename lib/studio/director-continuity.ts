import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { prepareDirectorText } from "@/lib/studio/director-text";
import { downstreamLabels } from "@/lib/episodes/adaptation";
import { requestOpenAiStructured } from "@/lib/llm/openai-structured";
import { resolveProductionConfiguration } from "@/lib/production-configuration/store";
import { PROMPT_IDS, renderPrompt } from "@/lib/prompts";
import { prisma } from "@/lib/server/prisma";
import {
  ContinuityError, diagnosisSchema, locateIssues, reviseExcerpt, sampleScripts, surroundingLines,
  type ContinuityAction, type ContinuityEstimate,
} from "./director-continuity-contract";
import {
  continuityHash, continuityOverview, doctorTrace, projectMemories, readContinuityProject,
  relevantMemory, type ContinuityOwner,
} from "./director-continuity-memory";

async function permissions(owner: ContinuityOwner) {
  const configuration = await resolveProductionConfiguration(owner.userId, owner);
  const agent = configuration.agents[PROMPT_IDS.STUDIO_WORKFLOW_AGENT];
  if (agent?.contextScopes && ["current_episode", "project_materials", "character_assets"].some(
    scope => !agent.contextScopes?.some(current => current === scope)))
    throw new ContinuityError("需要在导演助手配置中允许读取剧集、项目资料和角色资产。", 403);
  return { configuration, writable: !agent?.disabledOperations?.includes("revise_screenplay") };
}

export async function loadContinuity(owner: ContinuityOwner) {
  const { writable } = await permissions(owner);
  return continuityOverview(owner, await readContinuityProject(owner), writable);
}

function assertBaseline(project: Awaited<ReturnType<typeof readContinuityProject>>, revision: string) {
  if (continuityHash(project) !== revision)
    throw new ContinuityError("项目内容已经更新，请刷新资料并重新检查。");
}

async function revise(owner: ContinuityOwner, input: Extract<ContinuityAction, { action: "apply" | "undo" }>) {
  return prisma.$transaction(async tx => {
    const project = await readContinuityProject(owner, tx);
    assertBaseline(project, input.revision);
    const row = project.episodes.find(e => e.episodeNumber === input.episode);
    if (!row?.novelText) throw new ContinuityError("未找到对应的生产稿。", 404);
    if (downstreamLabels(row).length)
      throw new ContinuityError("已有下游制作数据，保留生产稿。请先核对分镜及声音任务。");
    const episodeId = row.id;
    if (await tx.workflowRun.count({ where: { ...owner, episodeId, status: { in: ["queued", "running", "paused", "canceling"] } } }))
      throw new ContinuityError("本集有未结束的制作任务，请在任务结束后重新检查。");
    const active = row.activeSourceId ? await tx.episodeSourceVersion.findFirst({
      where: { id: row.activeSourceId, episodeId }, select: { id: true, content: true, promptTrace: true },
    }) : null;
    if (row.activeSourceId && active?.content !== row.novelText)
      throw new ContinuityError("当前稿和已采用版本不一致，请先保存剧本。");
    const activate = async (source: { id: string; kind: string; content: string }) => {
      const updated = await tx.episode.updateMany({
        where: { id: episodeId, projectId: owner.projectId, activeSourceId: row.activeSourceId, novelText: row.novelText },
        data: { activeSourceId: source.id, activeSourceKind: source.kind, novelText: source.content },
      });
      if (!updated.count) throw new ContinuityError("当前稿已变动，请重新检查。");
    };
    if (input.action === "undo") {
      const trace = doctorTrace.safeParse(active?.promptTrace);
      if (!trace.success) throw new ContinuityError("只有当前采用的剧本医生修改可以撤回。");
      const parent = await tx.episodeSourceVersion.findFirst({
        where: { episodeId, id: trace.data.parentId }, select: { id: true, kind: true, content: true },
      });
      if (!parent) throw new ContinuityError("没有可恢复的旧稿。");
      return activate(parent);
    }
    const next = reviseExcerpt(row.novelText, input.original, input.replacement);
    const kind = row.activeSourceKind === "adapted" ? "adapted" : "original";
    const latest = await tx.episodeSourceVersion.aggregate({ where: { episodeId, kind }, _max: { version: true } });
    let version = latest._max.version ?? 0;
    const save = (content: string, parentId?: string) => tx.episodeSourceVersion.create({
      data: {
        episodeId, kind, content, id: randomUUID(), version: ++version, title: row.name, summary: row.description,
        sourceHash: createHash("sha256").update(content).digest("hex"),
        adaptationMode: kind === "adapted" ? "manual" : null,
        ...(parentId ? { promptTrace: { source: "director-continuity", parentId },
          changeSummary: [input.original + " → " + input.replacement] } : {}),
      },
    });
    const previous = active ?? await save(row.novelText);
    await activate(await save(next, previous.id));
  }, { isolationLevel: "Serializable" });
}

export async function runContinuity(owner: ContinuityOwner, input: ContinuityAction) {
  const { configuration, writable } = await permissions(owner);
  if (input.action === "apply" || input.action === "undo") {
    if (!writable) throw new ContinuityError("导演助手已停用改稿。", 403);
    await revise(owner, input);
    return { saved: true };
  }
  const project = await readContinuityProject(owner);
  assertBaseline(project, input.revision);
  if (input.action === "locate") {
    const text = project.episodes.find(row => row.episodeNumber === input.episode)?.novelText;
    if (!text) throw new ContinuityError("未找到对应的生产稿。", 404);
    return { lines: surroundingLines(text, input.line) };
  }
  const rows = project.episodes.filter(row =>
    row.episodeNumber >= input.start && row.episodeNumber <= input.end && row.novelText?.trim());
  if (!rows.length || rows.length > 100) throw new ContinuityError("请选择 1–100 集有正文的剧集。", 400);
  const full = new Map(rows.map(row => [row.episodeNumber, row.novelText!]));
  const scripts = sampleScripts(rows.map(row => ({ episode: row.episodeNumber, text: row.novelText! })));
  const memory = projectMemories(project).filter(entry => !entry.episode ||
    (entry.episode >= input.start && entry.episode <= input.end));
  const base = renderPrompt({
    id: PROMPT_IDS.STORY_PACKAGE_GENERATION, locale: input.locale,
    variables: {
      episode_count: String(project.episodes.length),
      project_context: JSON.stringify({
        instruction: input.instruction, scripts, reference: relevantMemory(memory, input.instruction, 9000),
      }),
      generation_task: [
        input.locale === "en"
          ? "Review the supplied script excerpts for evidenced character, relationship, prop, timing, clue, visual and preference inconsistencies or repeated beats. Reply in English but keep excerpts and revisions in the original script language. Only propose local revisions. Quote exact, unique contiguous substrings of the scripts for original (in episode) and evidence (in relatedEpisode), identifying different passages. The planned references are not proof. Do not infer a missing event across a gap. Return an empty issues list if uncertain."
          : "仅对提供的剧本摘录做剧本体检，核对人物状态、信息差、关系、时间线、道具、伏笔、视觉偏好和重复桥段。返回简体中文。只提局部修订建议。original 必须逐字引用 episode 集中唯一一段原文。evidence 必须是 relatedEpisode 集中另一段可以唯一定位的连续原文。两处必须来自 scripts.excerpts。大纲和参考设定不能作为已发生的事实。摘录之间可能缺文，不能据此推测遗漏。replacement 只给保留原格式和语种的替换句。没有充分证据时 issues 为空。",
        JSON.stringify(z.toJSONSchema(diagnosisSchema)),
      ].join("\n"),
    },
  });
  const prepared = await prepareDirectorText(owner, base, configuration, input, input.revision);
  const estimate: ContinuityEstimate = {
    count: rows.length, sampled: scripts.filter(s => s.sampled).map(s => s.episode), ...prepared.estimate,
  };
  if (input.action === "estimate") return { estimate };
  if (estimate.key !== input.key) throw new ContinuityError("报价或检查范围已更新，请重新估价。");
  const result = await prepared.execute("director_continuity", randomUUID(), provider => requestOpenAiStructured({
    ...provider, prompt: base, schema: diagnosisSchema, temperature: 0.15, timeoutMs: 180000, maxCorrectionAttempts: 0,
  }));
  return { issues: locateIssues(result.data.issues, scripts, full) };
}
