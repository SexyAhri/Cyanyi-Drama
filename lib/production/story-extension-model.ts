import { createHash } from "node:crypto";
import { z } from "zod";
import { prepareDirectorText } from "@/lib/studio/director-text";
import { requestOpenAiStructured } from "@/lib/llm/openai-structured";
import { resolveProductionConfiguration } from "@/lib/production-configuration/store";
import { PROMPT_IDS, renderPrompt } from "@/lib/prompts";
import { extensionProposal, extensionRangeIssues, type ExtensionParameters, type ExtensionQuote } from "./story-extension-contract";
import type { StoryPackage } from "./story-package-contract";

export function extensionFingerprint(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

export async function prepareExtension(
  owner: { userId: string; projectId: string },
  source: { story: StoryPackage; setup: unknown; lastTexts: unknown; previousArc?: string },
  input: ExtensionParameters,
) {
  const { story } = source;
  const start = story.format.episodeCount + 1;
  const end = start + input.count - 1;
  const en = input.locale === "en";
  const prompt = renderPrompt({
    id: PROMPT_IDS.STORY_PACKAGE_GENERATION, locale: input.locale,
    variables: {
      episode_count: String(input.target),
      project_context: JSON.stringify({
        userSetup: source.setup, targetEpisodes: input.target, mode: input.mode,
        direction: input.direction, previousArc: source.previousArc, latestAdoptedScripts: source.lastTexts,
        locked: {
          title: story.title, synopsis: story.synopsis, worldRules: story.worldRules,
          creativeProhibitions: story.creativeProhibitions, productionConstraints: story.productionConstraints,
          characters: story.characters.map(({ name, relationships, motivation, arc }) => ({ name, relationships, motivation, arc })),
          locations: story.locations.map(item => item.name), props: story.props.map(item => item.name),
          foreshadowing: story.foreshadowing, reversals: story.reversals,
          episodeOutlines: story.episodeOutlines.map(item => item.episodeNumber >= start - 5 ? item :
            { episodeNumber: item.episodeNumber, title: item.title, summary: item.summary.slice(0, 150) }),
        },
      }),
      generation_task: [
        en
          ? `Lock episodes 1–${start - 1}. Write only episodes ${start}–${end}, inclusive, in order. Target ${input.target}. In continuity identify unresolved clues, character states, and constraints with episode references. In arc describe phases through the target. Respect the existing ending and cast. Mode continue follows it, season opens a new conflict and extra is a side story. Do not force an ending before the target. Keep each outline specific, with a new action, a cost, a clue and a payoff.`
          : `锁定第 1–${start - 1} 集，仅按顺序输出第 ${start}–${end} 集大纲，每集一条。目标共 ${input.target} 集。continuity 标注集号，梳理已兑现的结局、角色状态、未回收线索与延续约束，以已采用正文为准。arc 写到目标集数的分阶段走向。continue 顺接前情，season 保留旧结局另开新矛盾，extra 写独立番外。保留现有人物、场景和道具范围。本批未到目标时不强行完结。每集写清具体行动、代价、伏笔与兑现，禁止复述已完成的事件。`,
        JSON.stringify(z.toJSONSchema(extensionProposal)),
      ].join("\n"),
    },
  });
  const configuration = await resolveProductionConfiguration(owner.userId, { projectId: owner.projectId });
  const { estimate, execute } = await prepareDirectorText(owner, prompt, configuration, input, input.baseId);
  const [primary, fallback] = estimate.models;
  const quote: ExtensionQuote = {
    key: estimate.key, model: primary.name, amount: primary.amount,
    fallback: fallback?.name, fallbackAmount: fallback?.amount,
  };
  return {
    quote,
    generate: (id: string) => execute("story_extension", id, provider => requestOpenAiStructured({
      ...provider, prompt, schema: extensionProposal, temperature: 0.65, stream: true,
      timeoutMs: 270_000, maxCorrectionAttempts: 1,
      validate: proposal => extensionRangeIssues(proposal, start, input.count),
    })),
  };
}
