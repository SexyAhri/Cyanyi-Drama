import { compileScriptEpisode, previousScriptEpisodeSchema, scriptEpisodeInstructions, scriptEpisodeSchema } from "./script-scene";
import { planScriptRepair, trackScriptDraft } from "./script-recovery";
import { normalizeOriginalEpisode } from "./original-episode-contract";
import { createHash, randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/server/prisma";
import { resolveEpisodeTextProvider } from "@/lib/episodes/provider";
import { currentProductionConfiguration } from "@/lib/production-configuration/context";
import { workflowCacheFingerprint } from "@/lib/workflow/cache-fingerprint";
import { recordWorkflowArtifactReuse } from "@/lib/workflow/request-events";
import { requestOpenAiStructured } from "@/lib/llm/openai-structured";
import { PROMPT_IDS, renderPrompt } from "@/lib/prompts";
import {
  sourceFingerprint,
  type SourceTaskHooks,
} from "@/lib/episodes/long-source";
import { serializeBudgetedContext } from "@/lib/studio/context-budget";
import {
  StoryPackageSchema,
  StoryPackageFirstEpisodeGenerationSchema,
  StoryPackageFirstEpisodeSchema,
  type StoryPackage,
} from "./story-package-contract";
import { recurringSceneCount, resolveStoryProductionConstraints, validateStoryProductionConstraints, type StoryProductionConstraints } from "./story-quality-contract";
import {
  renderPackageScene,
  seedPackageProduction,
} from "./story-package-production";

const legacyEpisode = StoryPackageFirstEpisodeGenerationSchema.shape.firstEpisode;
const formats = {
  v4: z.object({ episode: legacyEpisode }),
  v5: z.object({ episode: legacyEpisode.extend({
    scenes: z.array(legacyEpisode.shape.scenes.element.omit({ imageReferenceSlots: true, videoPrompt: true })).min(1),
  }) }),
  v6: z.object({ episode: previousScriptEpisodeSchema }),
  v7: z.object({ episode: scriptEpisodeSchema }),
};
const EpisodeSchema = formats.v7;

export async function generateOriginalEpisode(
  input: {
    userId: string;
    projectId: string;
    episodeId: string;
    channelId: string;
    model: string;
    locale: "zh" | "en";
    workflowId: string;
    instructions?: string;
  },
  hooks: SourceTaskHooks,
) {
  const episode = await prisma.episode.findFirst({
    where: {
      id: input.episodeId,
      projectId: input.projectId,
      project: { userId: input.userId },
    },
    include: { project: { include: { config: true } } },
  });
  if (!episode || episode.episodeNumber < 2)
    throw new Error("请选择原创策划中的后续剧集");
  const rows = await prisma.productionDeliverable.findMany({
    where: {
      projectId: input.projectId,
      userId: input.userId,
      deliverableType: "story_bible",
      status: { in: ["approved", "locked"] },
      supersededAt: null,
    },
    orderBy: { updatedAt: "desc" },
    take: 10,
  });
  const parent = rows.find((row) => {
    const payload = row.payload as {
      packageFormat?: string;
      adoption?: { episodeIds?: string[] };
    } | null;
    return (
      payload?.packageFormat === "cyanyi-story-package-v1" &&
      payload.adoption?.episodeIds?.includes(episode.id)
    );
  });
  if (!parent) throw new Error("本集没有已采用的原创策划；请先采用策划包");
  const payload = parent.payload as { storyPackage: unknown; setup?: { storyIdea?: string } };
  const story = StoryPackageSchema.parse(payload.storyPackage);
  const registryConstraints = story.productionConstraints ?? {};
  const requestedEpisodeConstraints = resolveStoryProductionConstraints(input.instructions ?? "");
  const recurring = recurringSceneCount(payload.setup?.storyIdea ?? "");
  // The adopted registry and first episode do not fix the next episode's cast, sets or scene count.
  const constraints: StoryProductionConstraints = {
    ...(recurring !== undefined ? { sceneCount: recurring } : {}),
    ...(registryConstraints.targetDurationSeconds !== undefined ? { targetDurationSeconds: registryConstraints.targetDurationSeconds } : {}),
    ...(registryConstraints.propPolicy !== undefined ? { propPolicy: registryConstraints.propPolicy } : {}),
    ...requestedEpisodeConstraints,
  };
  const frozenConstraints = { registry: registryConstraints, episode: constraints };
  const priorConstraints = { ...constraints };
  if (!requestedEpisodeConstraints.sceneCount) {
    if (registryConstraints.sceneCount) priorConstraints.sceneCount = registryConstraints.sceneCount;
    else delete priorConstraints.sceneCount;
  }
  const targetDurationSeconds = constraints.targetDurationSeconds
    ?? episode.project.config?.episodeTargetDurationSeconds
    ?? story.format.episodeDurationSeconds;
  const validateConstraints = (candidate: StoryPackage["firstEpisode"]) => [
    ...validateStoryProductionConstraints({
      characters: [...new Set(candidate.scenes.flatMap(scene => scene.characters))].map(name => ({ name })),
      locations: [...new Set(candidate.scenes.map(scene => scene.location))].map(name => ({ name })),
      props: [...new Set(candidate.scenes.flatMap(scene => scene.props))].map(name => ({ name })),
      firstEpisode: candidate,
    }, constraints),
  ];
  const outline = story.episodeOutlines.find(
    (item) => item.episodeNumber === episode.episodeNumber,
  );
  if (!outline) throw new Error("策划包缺少本集大纲");
  const previous = await prisma.episode.findUnique({
    where: {
      projectId_episodeNumber: {
        projectId: input.projectId,
        episodeNumber: episode.episodeNumber - 1,
      },
    },
    select: { id: true, name: true, novelText: true },
  });
  if (!previous?.novelText?.trim())
    throw new Error("请先完成并采用上一集正文，以便续写保持衔接");
  const previousHash = sourceFingerprint(previous.novelText);
  const fingerprint = (version: keyof typeof formats) => workflowCacheFingerprint({
    source: {
      episodeId: episode.id,
      episodeNumber: episode.episodeNumber,
      previousHash,
      packageId: parent.id,
      packageVersion: parent.version,
      packageSourceHash: sourceFingerprint(story),
      outline,
      instructions: input.instructions ?? "",
      productionConstraints: version === "v7" ? frozenConstraints : { registry: registryConstraints, episode: priorConstraints },
    },
    prompt: `${PROMPT_IDS.STORY_PACKAGE_GENERATION}:original-episode-format-${version}`,
    promptVersion: `original-episode-${version}`,
    channelId: input.channelId,
    model: input.model,
    agentConfiguration: currentProductionConfiguration()?.snapshot ?? null,
    parameters: {
      locale: input.locale,
      temperature: 0.45,
      timeoutMs: 270_000,
      stream: true,
      schema: z.toJSONSchema(formats[version]),
      projectSettings: {
        artStyle: episode.project.config?.artStyle,
        ratio: episode.project.config?.videoRatio,
        targetSeconds: targetDurationSeconds,
      },
    },
  });
  const frozenInput = {
    episodeId: episode.id,
    episodeNumber: episode.episodeNumber,
    packageId: parent.id,
    packageVersion: parent.version,
    packageSourceHash: sourceFingerprint(story),
    previousEpisodeId: previous.id,
    previousEpisodeHash: previousHash,
    outline,
    instructions: input.instructions ?? "",
    productionConstraints: frozenConstraints,
    targetDurationSeconds,
  };
  const versions = (["v7", "v6", "v5", "v4"] as const).map(version => ({ version, key: fingerprint(version) }));
  async function findArtifact(type: string) {
    for (const identity of versions) {
      const data = await hooks.loadArtifact(type, identity.key);
      if (data) return { ...identity, data };
    }
  }
  const completed = await findArtifact("original.completed");
  const sourceId = (completed?.data as { sourceId?: unknown } | undefined)?.sourceId;
  if (completed && typeof sourceId === "string") {
    const savedSource = await prisma.episodeSourceVersion.findFirst({
      where: {
        id: sourceId,
        episodeId: episode.id,
        kind: "adapted",
        sourceHash: { not: "" },
        content: { not: "" },
        instructions: { startsWith: `策划包 ${parent.id} v${parent.version}；原创续写 ` },
      },
      select: { id: true },
    });
    if (savedSource) {
      await recordWorkflowArtifactReuse({
        recordRequest: hooks.recordRequest,
        request: {
          requestId: randomUUID(),
          requestType: "original_episode_completion",
          targetType: "episode",
          targetId: episode.id,
          provider: input.channelId,
          model: input.model,
          inputHash: completed.key,
          input: frozenInput,
          cacheVersion: "workflow-cache-v2",
          promptVersion: `original-episode-${completed.version}`,
          promptVersionHash: sourceFingerprint(`${PROMPT_IDS.STORY_PACKAGE_GENERATION}:original-episode-format-${completed.version}`),
        },
        artifactRefs: [`original.completed:${completed.key}`, `episode.source_version:${savedSource.id}`],
        reuseReason: "cache_fingerprint_match",
      });
      return completed.data;
    }
  }
  const prepareEpisode = ({ episode: script }: z.infer<typeof EpisodeSchema>) =>
    compileScriptEpisode(scriptEpisodeSchema.parse(script), {
      assets: story,
      constraints,
      targetSeconds: targetDurationSeconds,
      locale: input.locale,
      style: episode.project.config?.artStyle || story.format.artStyle,
      ratio: episode.project.config?.videoRatio || story.format.aspectRatio,
    });
  const validateEpisode = (candidate: StoryPackage["firstEpisode"]) =>
    validateConstraints(candidate).map(issue => ({ ...issue, path: issue.path.replace(/^firstEpisode/, "episode") }));
  const saved = hooks.reusePreviousResults === false ? undefined : await findArtifact("original.episode");
  const parsed = StoryPackageFirstEpisodeSchema.shape.firstEpisode.safeParse((saved?.data as { episode?: unknown })?.episode);
  const restored = parsed.success && (saved?.version === "v4" || saved?.version === "v5")
    ? normalizeOriginalEpisode(parsed.data, story, input.locale)
    : parsed.data;
  const cached = restored && restored.targetDurationSeconds === targetDurationSeconds &&
    !validateEpisode(restored).length ? restored : null;
  const { key, version } = cached && saved ? saved : versions[0];
  await hooks.assertActive();
  const repair = cached || hooks.reusePreviousResults === false ? undefined : planScriptRepair(
    (await findArtifact("original.episode.draft"))?.data, constraints,
  );
  await hooks.reportProgress?.(repair
    ? `已保留 ${repair.total - repair.missing.length} 场，正在补写第 ${repair.missing.join("、")} 场`
    : `正在依据第 ${episode.episodeNumber} 集大纲续写正文`);
  let draft: StoryPackage["firstEpisode"] | undefined;
  const tracker = trackScriptDraft(repair, outline.title);
  const result = cached
    ? null
    : await requestOpenAiStructured({
        ...await resolveEpisodeTextProvider(input),
        schema: EpisodeSchema,
        normalizeRaw: tracker.normalize,
        prepareCorrection: () => tracker.prepareCorrection({
          constraints, locale: input.locale, seconds: targetDurationSeconds, root: "episode",
          checkpoint: async (script, missing) => {
            await hooks.assertActive();
            await hooks.persistArtifact("original.episode.draft", key, { episode: script });
            if (missing.length) await hooks.reportProgress?.(input.locale === "en"
              ? `Completing scenes ${missing.join(", ")}`
              : `正在补写第 ${missing.join("、")} 场`);
          },
        }),
        maxCorrectionAttempts: 1,
        timeoutMs: 270_000,
        stream: true,
        temperature: 0.45,
        prompt: renderPrompt({
          id: PROMPT_IDS.STORY_PACKAGE_GENERATION,
          locale: input.locale,
          variables: {
            episode_count: String(story.episodeOutlines.length),
            project_context: serializeBudgetedContext(
              {
                series: {
                  resolvedSetup: story.resolvedSetup,
                  title: story.title,
                  synopsis: story.synopsis,
                  worldRules: story.worldRules,
                  creativeProhibitions: story.creativeProhibitions,
                  format: story.format,
                },
                targetOutline: outline,
                ...(repair && { savedScenes: repair.context, scenesToWrite: repair.missing }),
                previousEpisode: {
                  name: previous.name,
                  ending: previous.novelText.slice(-8000),
                },
                nextOutline: story.episodeOutlines.find(
                  (item) => item.episodeNumber === episode.episodeNumber + 1,
                ),
                characters: story.characters.map(({ name, storyFunction, personality, motivation, relationships, voiceStyle }) =>
                  ({ name, storyFunction, personality, motivation, relationships, voiceStyle })),
                locations: story.locations.map(({ name, storyFunction }) => ({ name, storyFunction })),
                props: story.props.map(({ name, storyFunction }) => ({ name, storyFunction })),
                productionConstraints: constraints,
                project: {
                  artStyle: episode.project.config?.artStyle,
                  ratio: episode.project.config?.videoRatio,
                  targetSeconds: targetDurationSeconds,
                },
                userInstructions: input.instructions ?? "",
              },
              32_000,
            ),
            generation_task: [
              `从上一集实际结尾接写第 ${episode.episodeNumber} 集，只输出 episode。遵循本集大纲和人物关系，不复述上一集，不提前消耗下集情节。`,
              repair
                ? repair.task(input.locale, targetDurationSeconds)
                : `全集目标 ${targetDurationSeconds} 秒。${constraints.sceneCount ? "写 " + constraints.sceneCount + " 场。" : "按剧情自然分场。"}`,
              "使用已有资产时保留全名。临时人物或地点按剧情如实写，不借用其他人物或地点。普通物件只写进动作。",
              scriptEpisodeInstructions(input.locale),
              `JSON Schema ${JSON.stringify(z.toJSONSchema(EpisodeSchema))}`,
            ].join("\n"),
          },
        }),
        validate: (value) => {
          draft = prepareEpisode(value);
          const issues = validateEpisode(draft);
          return issues.length ? issues : tracker.checkPacing(targetDurationSeconds, "episode", constraints.sceneCount);
        },
      }).catch(async error => {
        if (draft || tracker.draft) {
          await hooks.assertActive();
          await hooks.persistArtifact("original.episode.draft", key, { episode: draft ?? tracker.draft });
        }
        throw error;
      });
  if (cached) {
    await recordWorkflowArtifactReuse({
      recordRequest: hooks.recordRequest,
      request: {
        requestId: randomUUID(),
        requestType: "original_episode_generation",
        targetType: "episode",
        targetId: episode.id,
        provider: input.channelId,
        model: input.model,
        inputHash: key,
        input: frozenInput,
        cacheVersion: "workflow-cache-v2",
        promptVersion: `original-episode-${version}`,
        promptVersionHash: sourceFingerprint(`${PROMPT_IDS.STORY_PACKAGE_GENERATION}:original-episode-format-${version}`),
      },
      artifactRefs: [`original.episode:${key}`],
      reuseReason: "cache_fingerprint_match",
    });
  }
  const generatedEpisode = result ? prepareEpisode(result.data) : cached;
  if (!generatedEpisode) throw new Error("没有可用的续写正文");
  if (result) {
    await hooks.persistArtifact("original.episode", key, { episode: generatedEpisode });
    if ("trace" in result)
      await hooks.persistArtifact("prompt.trace", key, result.trace);
  }
  await hooks.assertActive();
  const content = generatedEpisode.scenes
    .map(renderPackageScene)
    .join("\n\n");
  const output = await prisma.$transaction(
    async (tx) => {
      const current = await tx.episode.findUnique({
        where: { id: episode.id },
        include: {
          _count: {
            select: {
              clips: true,
              voiceLines: true,
              mediaTasks: true,
            },
          },
          storyboard: { select: { id: true } },
          editorProject: { select: { id: true } },
        },
      });
      const previousNow = await tx.episode.findUnique({
        where: { id: previous.id },
        select: { novelText: true },
      });
      const parentNow = await tx.productionDeliverable.findUnique({
        where: { id: parent.id },
        select: { status: true, supersededAt: true },
      });
      if (
        !current ||
        sourceFingerprint(previousNow?.novelText) !== previousHash ||
        parentNow?.supersededAt ||
        !["approved", "locked"].includes(parentNow?.status ?? "")
      )
        throw new Error("前集正文或策划版本已变化，请刷新后续写");
      const existing = await tx.episodeSourceVersion.findFirst({
        where: {
          episodeId: episode.id,
          instructions: `策划包 ${parent.id} v${parent.version}；原创续写 ${input.workflowId}`,
        },
      });
      if (existing)
        return {
          sourceId: existing.id,
          episodeId: episode.id,
          adopted: current.activeSourceId === existing.id,
          visualProfileCount: 0,
        };
      const latest = await tx.episodeSourceVersion.findFirst({
        where: { episodeId: episode.id, kind: "adapted" },
        orderBy: { version: "desc" },
        select: { version: true },
      });
      const source = await tx.episodeSourceVersion.create({
        data: {
          id: randomUUID(),
          episodeId: episode.id,
          kind: "adapted",
          version: (latest?.version ?? 0) + 1,
          title: generatedEpisode.title,
          summary: generatedEpisode.synopsis,
          content,
          sourceHash: createHash("sha256").update(content).digest("hex"),
          channelId: input.channelId,
          model: input.model,
          instructions: `策划包 ${parent.id} v${parent.version}；原创续写 ${input.workflowId}`,
          promptTrace: {
            parentPackageId: parent.id,
            previousHash,
            episode: generatedEpisode,
          } as unknown as Prisma.InputJsonValue,
        },
      });
      const adopt =
        !current.novelText?.trim() &&
        !current.activeSourceId &&
        !current.storyboard &&
        !current.editorProject &&
        !current._count.clips &&
        !current._count.voiceLines &&
        !current._count.mediaTasks;
      if (adopt) {
        await tx.episode.update({
          where: { id: episode.id },
          data: {
            novelText: content,
            activeSourceId: source.id,
            activeSourceKind: "adapted",
            name: generatedEpisode.title,
          },
        });
      }
      return {
        sourceId: source.id,
        episodeId: episode.id,
        adopted: adopt,
        sceneCount: generatedEpisode.scenes.length,
        visualProfileCount: 0,
      };
    },
    {
      isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
      timeout: 30_000,
    },
  );
  // The next episode depends only on the adopted text. A failed shot transaction
  // can be retried by reuse-package with the saved source and no model call.
  let production: "pending" | "synced" | "unchanged" = "unchanged";
  if (output.adopted) {
    await hooks.assertActive();
    try {
      const synced = await prisma.$transaction(tx => seedPackageProduction(tx, {
        userId: input.userId,
        projectId: input.projectId,
        episodeId: episode.id,
        deliverableId: parent.id,
        story: { ...story, firstEpisode: generatedEpisode },
        episodeNumber: episode.episodeNumber,
        allowWorkflowId: input.workflowId,
      }), { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 30_000 });
      if (synced) production = "synced";
    } catch (error) {
      await hooks.assertActive();
      production = "pending";
      console.warn("Episode shot sync pending", episode.id, error instanceof Error ? error.name : "unknown");
      await hooks.reportProgress?.("正文已保存，分镜暂未同步。重新打开本集即可从已保存的正文同步。");
    }
  }
  const completedOutput = { ...output, production };
  await hooks.persistArtifact("original.completed", key, completedOutput);
  return completedOutput;
}
