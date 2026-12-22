import { bindRegistry, projectRegistry, registrySelect } from "./visual-bindings";
import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/server/prisma";
import { parseApprovedScreenplay } from "@/lib/novel/approved-screenplay-parser";
import { screenplayConversionSchema } from "@/lib/prompts/schemas";
import { StoryPackageSchema, StoryPackageFirstEpisodeSchema, type StoryPackage } from "./story-package-contract";
import { planStoryShots, type ShotRange } from "./story-shot-plan";
import { projectShotRange } from "./project-shot-range";

type PackageScene = StoryPackage["firstEpisode"]["scenes"][number];

function renderScene(scene: PackageScene, heading: string) {
  return [
    `场次 ${scene.sceneNumber}｜时长：${scene.durationSeconds}秒｜${heading}`,
    `人物：${scene.characters.join("、")}`, `道具：${scene.props.join("、")}`,
    `画面与动作：${scene.action}`, "对白/旁白：",
    ...scene.dialogue.map(line => `${line.speaker}：${line.line}`),
    `镜头：${scene.camera}`, `声音：${scene.sound}`,
  ].join("\n");
}

// Pass the writer's actual time through the editable script and the director
// input. Free-form titles from older packages need not be location headings.
export function renderPackageScene(scene: PackageScene) {
  const heading = scene.heading.trim().replace(/\s*[·•]\s*/gu, "·");
  const placeAndTime = heading.replace(/^(?:内景|外景|内|外|INT|EXT)·/iu, "");
  return renderScene(scene, placeAndTime.startsWith(scene.location + "·") && !/[\r\n｜|]/u.test(heading)
    ? heading : scene.location);
}

function renderLocationOnly(scene: PackageScene) {
  return renderScene(scene, scene.location);
}

function renderLegacyPackageScene(scene: PackageScene) {
  return [
    `${scene.sceneNumber}. ${scene.heading}`, `时长：${scene.durationSeconds}秒`,
    `人物：${scene.characters.join("、")}`, `场景：${scene.location}`, `道具：${scene.props.join("、")}`,
    scene.action, ...scene.dialogue.map(line => `${line.speaker}：${line.line}`),
    `镜头：${scene.camera}`, `声音：${scene.sound}`, `场末状态：${scene.endState}`,
  ].join("\n");
}

export function buildShotDrafts(story: StoryPackage, deliverableId: string, limits: ShotRange) {
  const shots = planStoryShots(story, limits);
  let elapsed = 0, panelIndex = 0;
  return story.firstEpisode.scenes.map((scene, i) => {
    const parsed = parseApprovedScreenplay(renderPackageScene(scene))[0];
    return shots[i].map((shot, clipPanelIndex) => {
      const dialogueLines = shot.lines.map(line => ({
        ...line, sourceId: line.id, id: randomUUID(),
        delivery: parsed.lines[line.order]?.kind ?? "dialogue",
      }));
      const spoken = dialogueLines.filter(line => line.delivery === "dialogue");
      const speakers = [...new Set(spoken.map(line => line.speaker))];
      const design = scene.productionDesign;
      const srtStart = elapsed;
      elapsed += shot.duration;
      return { dialogueLines, panel: {
        clipPanelIndex, panelIndex: panelIndex++, sceneNumber: scene.sceneNumber - 1,
        description: shot.description, cameraMove: shot.camera, locationName: scene.location,
        charactersJson: JSON.stringify(shot.characters), propsJson: JSON.stringify(shot.props),
        imagePrompt: shot.imagePrompt, videoPrompt: shot.videoPrompt,
        durationSeconds: shot.duration, srtStart, srtEnd: elapsed,
        speakingCharacter: speakers.length === 1 ? speakers[0] : null,
        lipSyncText: speakers.length === 1 ? spoken.map(line => line.content).join("\n") : null,
        voiceoverText: dialogueLines.filter(line => line.delivery === "voiceover").map(line => line.content).join("\n") || null,
        subtitleText: dialogueLines.map(line => line.speaker + "：" + line.content).join("\n"),
        endStateJson: JSON.stringify(shot.end), startStateJson: JSON.stringify(shot.start),
        motionBeatsJson: JSON.stringify(shot.motionBeats),
        actingNotesJson: design ? JSON.stringify({ characters: design.acting.filter(actor => shot.characters.includes(actor.name)) }) : null,
        photographyRules: design ? JSON.stringify({ ...design.photography, camera: shot.camera }) : null,
        vfxCuesJson: JSON.stringify(shot.vfx ?? []), sfxCuesJson: JSON.stringify(shot.sfx ?? []),
        worldContextJson: JSON.stringify({ source: "story-package", deliverableId, ...design?.worldContext,
          sceneNumber: scene.sceneNumber, imageReferenceSlots: shot.slots, dialogueLedger: dialogueLines,
          continuityTransitions: clipPanelIndex === shots[i].length - 1 ? scene.continuity?.transitions ?? [] : [],
          keyframeMoment: "start",
          referenceScopes: shot.slots.map(slot => ({ assetName: slot.name,
            inherit: ["已确认的资产外观设定"], exclude: ["参考图中的临时姿态和动作"] })) }),
        status: "draft",
      } };
    });
  });
}

/** Copy approved package material into the existing editors, without an LLM call. */
export async function seedPackageProduction(tx: Prisma.TransactionClient, input: {
  userId: string; projectId: string; episodeId: string; deliverableId: string; story: StoryPackage;
  episodeNumber?: number; allowWorkflowId?: string;
}) {
  const episode = await tx.episode.findFirst({
    where: { id: input.episodeId, projectId: input.projectId, project: { userId: input.userId } },
    include: { clips: true, storyboard: true, voiceLines: true, project: { select: { ...registrySelect, config: { select: { videoModel: true } } } } },
  });
  const activeSource = episode?.activeSourceId ? await tx.episodeSourceVersion.findUnique({ where: { id: episode.activeSourceId } }) : null;
  if (!episode || episode.episodeNumber !== (input.episodeNumber ?? 1) ||
      !activeSource?.instructions?.startsWith(`策划包 ${input.deliverableId} `)) return false;
  // Partial or edited production work is authoritative; never graft a different source onto it.
  if (episode.clips.length || episode.storyboard || episode.voiceLines.length) return false;
  const renderSource = [renderPackageScene, renderLocationOnly, renderLegacyPackageScene].find(
    render => episode.novelText === input.story.firstEpisode.scenes.map(render).join("\n\n"),
  );
  if (!renderSource) return false;
  const active = await tx.workflowRun.count({ where: { episodeId: episode.id,
    ...(input.allowWorkflowId ? { id: { not: input.allowWorkflowId } } : {}),
    status: { in: ["queued", "running", "paused", "canceling"] } } });
  if (active) throw new Error("本集正在制作，请完成或取消任务后再同步策划内容");
  const storyboardId = randomUUID();
  await tx.storyboard.create({ data: { id: storyboardId, projectId: input.projectId,
    episodeId: episode.id, status: "director_review_required" } });
  const limits = await projectShotRange(tx, input.userId, episode.project.config?.videoModel);
  const drafts = buildShotDrafts(input.story, input.deliverableId, limits);
  const registry = projectRegistry(episode.project);
  let lineIndex = 0;
  for (const [clipIndex, scene] of input.story.firstEpisode.scenes.entries()) {
    const clipId = randomUUID();
    const sceneText = renderPackageScene(scene);
    const sourceText = renderSource(scene);
    const parsed = parseApprovedScreenplay(sceneText)[0];
    const time = parsed.time !== "未指定时间" ? parsed.time :
      scene.heading.match(/[·•]\s*(凌晨|黎明|清晨|晨|早晨|早|上午|正午|中午|午后|下午|黄昏|傍晚|夜晚|深夜|夜|日|白天|day|night|morning|afternoon|evening)\s*$/iu)?.[1];
    const screenplay = screenplayConversionSchema.parse({ clipId, originalText: sourceText, scenes: [{
      sceneNumber: 0, heading: { intExt: /外景|\bEXT\b/i.test(scene.heading) ? "EXT" : parsed.intExt, location: scene.location, time: time ?? parsed.time },
      description: `镜头：${scene.camera}\n声音：${scene.sound}`, characters: scene.characters,
      content: [{ type: "action", text: scene.action }, ...parsed.lines.map(line =>
        line.kind === "voiceover" ? { type: "voiceover", character: line.character, text: line.text } :
          { type: "dialogue", character: line.character, parenthetical: line.parenthetical, lines: line.text })],
    }] });
    await tx.storyClip.create({ data: { id: clipId, projectId: input.projectId, episodeId: episode.id,
      clipIndex, summary: scene.heading, content: sourceText, screenplay: JSON.stringify(screenplay),
      charactersJson: JSON.stringify(scene.characters), locationsJson: JSON.stringify([scene.location]),
      propsJson: JSON.stringify(scene.props), status: "screenplay_ready", shotCount: drafts[clipIndex].length } });
    for (const { panel, dialogueLines } of drafts[clipIndex]) {
      const panelId = randomUUID();
      const links = bindRegistry({
        characters: JSON.parse(panel.charactersJson), props: JSON.parse(panel.propsJson), locationName: panel.locationName,
      }, registry);
      const worldContextJson = JSON.stringify({ ...JSON.parse(panel.worldContextJson), assetBindings: { links } });
      await tx.storyboardPanel.create({ data: { ...panel, worldContextJson, id: panelId, storyboardId, clipId,
        sourceEvidenceJson: JSON.stringify([sourceText]) } });
      for (const line of dialogueLines) {
        await tx.voiceLine.create({ data: { id: line.id, episodeId: episode.id, lineIndex: lineIndex++,
          speaker: line.speaker, content: line.content, delivery: line.delivery, matchedPanelId: panelId,
          voiceProfilePrompt: input.story.characters.find(character => character.name === line.speaker)?.voiceStyle || null } });
      }
    }
  }
  return true;
}

/** Retrofit packages adopted before structured production was connected. */
export async function syncAdoptedPackageProduction(input: { userId: string; projectId: string; episodeId: string }) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await prisma.$transaction(async tx => {
    const source = await tx.episode.findFirst({ where: { id: input.episodeId, projectId: input.projectId,
      project: { userId: input.userId } }, select: { activeSourceId: true, episodeNumber: true } });
    const activeSource = source?.activeSourceId ? await tx.episodeSourceVersion.findUnique({ where: { id: source.activeSourceId } }) : null;
    const deliverableId = activeSource?.instructions?.match(/^策划包 (\S+) v\d+(?:；原创续写 \S+)?$/)?.[1];
    if (!deliverableId) return { synced: false };
    // An appended story preserves the script sources and asset registry of every ancestor.
    const row = await tx.productionDeliverable.findFirst({ where: {
      OR: [{ id: deliverableId }, {
        deliverableType: "story_bible",
        payload: { path: ["extension", "sourcePackageIds"], array_contains: [deliverableId] },
      }],
      projectId: input.projectId, userId: input.userId, status: { in: ["approved", "locked"] }, supersededAt: null } });
    const payload = row?.payload as Record<string, Prisma.JsonValue> | undefined;
    if (!payload?.adoption || payload.packageFormat !== "cyanyi-story-package-v1") return { synced: false };
    const story = StoryPackageSchema.parse(payload.storyPackage);
    if (source && source.episodeNumber > 1 && activeSource?.instructions?.includes("；原创续写 ")) {
      const trace = activeSource.promptTrace as Record<string, unknown> | null;
      const continued = StoryPackageFirstEpisodeSchema.shape.firstEpisode.safeParse(trace?.episode);
      if (!continued.success) return { synced: false };
      story.firstEpisode = continued.data;
    }
    return { synced: await seedPackageProduction(tx, { ...input, deliverableId,
      episodeNumber: source?.episodeNumber, story }) };
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 30000 });
    } catch (error) {
      if (attempt < 2 && error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034") continue;
      throw error;
    }
  }
}
