import { randomUUID } from "node:crypto";
import { z } from "zod";
import { prepareDirectorText } from "@/lib/studio/director-text";
import { requestOpenAiStructured } from "@/lib/llm/openai-structured";
import { getStoryboard } from "@/lib/novel/domain-store";
import type { StoryboardPanelRecord } from "@/lib/novel/domain-types";
import { archiveStoryboard, STORYBOARD_REVISION } from "@/lib/novel/storyboard-history";
import { resolveProductionConfiguration } from "@/lib/production-configuration/store";
import { PROMPT_IDS, renderPrompt } from "@/lib/prompts";
import { directorShotSchema } from "@/lib/prompts/schemas";
import { prisma } from "@/lib/server/prisma";
import { ShotEditError, shotUpdate, type ShotAction, type ShotResponse } from "./director-shot-contract";

type Scope = { userId: string; projectId: string; episodeId: string };
const priorBoard = z.object({
  id: z.string(), status: z.string(),
  panels: z.array(z.object({
    id: z.string(), cameraMove: z.string().nullable(), actingNotesJson: z.string().nullable(),
    sfxCuesJson: z.string().nullable(), description: z.string().nullable(), videoPrompt: z.string().nullable(),
    videoPromptDesignJson: z.string().nullable(),
  })),
});

function shotContext(p: StoryboardPanelRecord) {
  return {
    shot: p.panelIndex + 1, location: p.locationName, duration: p.durationSeconds, cast: p.characters,
    description: p.description, camera: p.cameraMove, acting: p.actingNotes, sounds: p.sfxCues,
    start: p.startState, end: p.endState, speech: [p.lipSyncText, p.voiceoverText],
  };
}

async function commit(scope: Scope, action: Extract<ShotAction, { action: "apply" | "undo" }>,
  panel: StoryboardPanelRecord, boardId: string, boardStatus: string) {
  const { projectId, userId, episodeId } = scope;
  const { panelId, version } = action;
  await prisma.$transaction(async tx => {
    const locked = await tx.storyboard.updateMany({
      where: { id: boardId, projectId, episodeId, project: { userId }, version },
      data: { version: { increment: 0 } },
    });
    if (!locked.count) throw new ShotEditError("分镜已更新，请重新载入。");
    if (await tx.mediaTask.count({ where: {
      ...scope, targetType: "storyboard_panel", targetId: panelId, status: { in: ["queued", "running", "canceling"] },
    } })) throw new ShotEditError("这格镜头的素材还在生成，结束后再修改。");
    const prior = action.action === "undo" ? await tx.productionDeliverable.findFirst({
      where: undoWhere(scope, action), select: { payload: true },
    }) : null;
    const saved = prior ? priorBoard.parse(prior.payload) : null;
    const old = saved?.panels.find(p => p.id === panelId);
    if (action.action === "undo" && (!old || saved?.id !== boardId))
      throw new ShotEditError("当前版本无法撤回这次镜头调整。");
    await archiveStoryboard(tx, scope, action.action === "apply" ? panelId : undefined);
    const data = action.action === "apply" ? shotUpdate(panel, action.actor, action.changes) : {
      cameraMove: old!.cameraMove, description: old!.description, actingNotesJson: old!.actingNotesJson,
      videoPrompt: old!.videoPrompt, videoPromptDesignJson: old!.videoPromptDesignJson, sfxCuesJson: old!.sfxCuesJson,
    };
    const written = await tx.storyboardPanel.updateMany({
      where: { id: panelId, storyboardId: boardId, updatedAt: new Date(action.updatedAt) }, data,
    });
    if (!written.count) throw new ShotEditError("镜头已在其他页面更新，请重新载入。");
    await tx.storyboard.update({ where: { id: boardId },
      data: { version: { increment: 1 }, status: saved?.status ?? boardStatus } });
  }, { timeout: 15000 });
  return { saved: true };
}

function undoWhere(scope: Scope, action: ShotAction) {
  return { ...scope, scopeType: "episode", scopeId: scope.episodeId, deliverableType: STORYBOARD_REVISION,
    status: "archived", version: action.version - 1, sourceRefs: { path: ["directorShot"], equals: action.panelId } };
}

export async function directShot(userId: string, projectId: string, input: ShotAction): Promise<ShotResponse> {
  const { episodeId, panelId } = input;
  const scope = { userId, projectId, episodeId };
  const board = await getStoryboard(userId, projectId, episodeId);
  const panel = board?.panels.find(p => p.id === panelId);
  if (!board || !panel) throw new ShotEditError("未找到所选镜头。", 404);
  if (board.version !== input.version || panel.updatedAt !== input.updatedAt)
    throw new ShotEditError("分镜已有改动，请重新载入。");
  const config = await resolveProductionConfiguration(userId, { projectId, episodeId, panelId });
  const director = config.agents[PROMPT_IDS.STUDIO_WORKFLOW_AGENT];
  if (director?.contextScopes && (!director.contextScopes.includes("selected_shot") || !director.contextScopes.includes("current_episode")))
    throw new ShotEditError("导演助手未被允许读取本集镜头。", 403);
  if (input.action === "inspect")
    return { undo: !!await prisma.productionDeliverable.findFirst({ where: undoWhere(scope, input), select: { id: true } }) };
  if (director?.disabledOperations?.includes("start_storyboard_generation"))
    throw new ShotEditError("当前导演助手已停用分镜制作。", 403);
  if (input.action === "apply" || input.action === "undo") return commit(scope, input, panel, board.id, board.status);
  if (input.actor && !panel.characters.includes(input.actor)) throw new ShotEditError("请重新选择镜头角色。");
  const prompt = renderPrompt({ id: PROMPT_IDS.DIRECTOR_SHOT, locale: input.locale, variables: {
    shot_json: JSON.stringify({ ...shotContext(panel), actor: input.actor }),
    neighbors_json: JSON.stringify(board.panels.filter(p => Math.abs(p.panelIndex - panel.panelIndex) === 1).map(shotContext)),
    instruction: input.instruction, output_schema: JSON.stringify(z.toJSONSchema(directorShotSchema)),
  } });
  const { estimate: quote, execute } = await prepareDirectorText(scope, prompt, config, input, [panelId, input.version, input.updatedAt]);
  if (input.action === "estimate") return { quote };
  if (input.key !== quote.key) throw new ShotEditError("镜头内容、模型或报价已变化，请重新估价。");
  const result = await execute("director_shot", randomUUID(), provider => requestOpenAiStructured({
    ...provider, prompt, schema: directorShotSchema, maxCorrectionAttempts: 0, temperature: 0.45, timeoutMs: 180000,
  }));
  return { direction: result.data };
}
