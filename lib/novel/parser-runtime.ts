import { isProductionTextProtocol } from "@/lib/llm/text-protocol";
import { randomUUID } from "node:crypto";
import { decryptSecret } from "@/lib/server/crypto";
import { accessibleChannelWhere } from "@/lib/server/channel-access";
import { prisma } from "@/lib/server/prisma";
import { structuredRequestOptions } from "@/lib/settings/runtime-contract";
import { loadUserRuntimeSettings } from "@/lib/settings/runtime-store";
import { supportsStoredStructuredOutputs } from "@/lib/agent/provider-types";
import { resolveFrozenTextProvider } from "@/lib/model-catalog/frozen-text";
import { requestOpenAiStructured } from "@/lib/llm/openai-structured";
import type { PromptExecutionTrace } from "@/lib/llm/openai-structured";
import {
  PROMPT_IDS,
  renderPrompt,
  type PromptLocale,
} from "@/lib/prompts";
import {
  characterAnalysisSchema,
  locationPropAnalysisSchema,
} from "@/lib/prompts/schemas";
import {
  normalizeCharacterAnalysisEvidence,
  normalizeLocationPropAnalysisEvidence,
} from "@/lib/prompts/validators";
import { trackWorkflowRequest, type WorkflowRequestUpdate } from "@/lib/workflow/request-events";
import { chunkSource, mapSourceTasks, sourceAnalysisConcurrency, sourceFingerprint } from "@/lib/episodes/long-source";
import { mergeCanonicalSummary } from "@/lib/assets/canonical-summary";
import {
  listNovelCharacters,
  listNovelLocations,
  upsertNovelCharacters,
  upsertNovelLocations,
} from "./domain-store";
import {
  listProductionProps,
  upsertProductionProps,
} from "@/lib/production/domain-store";

export type NovelParseInput = {
  projectId: string;
  episodeId: string;
  channelId: string;
  model: string;
  sourceText?: string;
  locale?: PromptLocale;
};

export type NovelParseOutput = {
  characters: Array<{
    name: string;
    aliases?: string[];
    profile?: Record<string, unknown>;
    introduction?: string | null;
    evidence: string[];
  }>;
  locations: Array<{
    name: string;
    summary?: string | null;
    evidence: string[];
  }>;
  props: Array<{
    name: string;
    summary?: string | null;
    evidence: string[];
  }>;
  promptTraces: PromptExecutionTrace[];
};

export type NovelParseRuntimeHooks = {
  assertActive: () => Promise<void>;
  persistArtifact: (
    artifactType: string,
    refId: string,
    payload: unknown,
  ) => Promise<void>;
  recordRequest?: (request: WorkflowRequestUpdate) => Promise<void>;
};

export async function parseNovelAndPersist(
  userId: string,
  input: NovelParseInput,
  hooks?: NovelParseRuntimeHooks,
) {
  const episode = await prisma.episode.findFirst({
    where: {
      id: input.episodeId,
      projectId: input.projectId,
      project: { userId },
    },
    select: { novelText: true },
  });
  if (!episode) throw new Error("NOVEL_EPISODE_NOT_FOUND");
  const sourceText = input.sourceText ?? episode.novelText;
  if (!sourceText?.trim()) throw new Error("NOVEL_SOURCE_TEXT_REQUIRED");

  let characters: Awaited<ReturnType<typeof upsertNovelCharacters>> = null;
  let locations: Awaited<ReturnType<typeof upsertNovelLocations>> = null;
  let props: Awaited<ReturnType<typeof upsertProductionProps>> = null;
  const parsed = await requestNovelParse(userId, input, sourceText, {
    assertActive: hooks?.assertActive ?? (async () => {}),
    persistArtifact: hooks?.persistArtifact,
    onCharacters: async (data, trace) => {
      characters = await persistAnalysisPart({
        hooks,
        artifactType: "analysis.characters",
        refId: "characters",
        data,
        trace,
        persist: () => upsertNovelCharacters(userId, input.projectId, data),
      });
    },
    onAssets: async (data, trace) => {
      const persisted = await Promise.allSettled([
        persistAnalysisPart({
          hooks,
          artifactType: "analysis.locations",
          refId: "locations",
          data: data.locations,
          trace,
          persist: () =>
            upsertNovelLocations(userId, input.projectId, data.locations, {
              summaryMode: "merge",
            }),
        }),
        persistAnalysisPart({
          hooks,
          artifactType: "analysis.props",
          refId: "props",
          data: data.props,
          trace,
          persistTrace: false,
          persist: () =>
            upsertProductionProps(userId, input.projectId, data.props, {
              summaryMode: "merge",
            }),
        }),
      ]);
      if (persisted[0].status === "fulfilled") locations = persisted[0].value;
      if (persisted[1].status === "fulfilled") props = persisted[1].value;
      const failed = persisted.find(
        (result): result is PromiseRejectedResult => result.status === "rejected",
      );
      if (failed) throw failed.reason;
    },
    recordRequest: hooks?.recordRequest,
  });
  if (!characters || !locations || !props)
    throw new Error("NOVEL_PARSE_PERSIST_FAILED");
  return {
    characters,
    locations,
    props,
    analysis: {
      characters: parsed.characters,
      locations: parsed.locations,
      props: parsed.props,
    },
    promptTraces: parsed.promptTraces,
    sourceLength: sourceText.length,
  };
}

async function persistAnalysisPart<T>(input: {
  hooks?: NovelParseRuntimeHooks;
  artifactType: string;
  refId: string;
  data: unknown;
  trace: PromptExecutionTrace;
  persistTrace?: boolean;
  persist: () => Promise<T>;
}) {
  await input.hooks?.assertActive();
  const persisted = await input.persist();
  await input.hooks?.persistArtifact(input.artifactType, input.refId, {
    data: input.data,
    trace: input.trace,
  });
  if (input.persistTrace !== false)
    await input.hooks?.persistArtifact(
      "prompt.trace",
      input.trace.promptId,
      input.trace,
    );
  return persisted;
}

async function requestNovelParse(
  userId: string,
  input: NovelParseInput,
  sourceText: string,
  callbacks?: {
    assertActive: () => Promise<void>;
    persistArtifact?: (artifactType: string, refId: string, payload: unknown) => Promise<void>;
    onCharacters: (
      data: NovelParseOutput["characters"],
      trace: PromptExecutionTrace,
    ) => Promise<void>;
    onAssets: (
      data: {
        locations: NovelParseOutput["locations"];
        props: NovelParseOutput["props"];
      },
      trace: PromptExecutionTrace,
    ) => Promise<void>;
    recordRequest?: (request: WorkflowRequestUpdate) => Promise<void>;
  },
) {
  const frozen = await resolveFrozenTextProvider({ ...input, userId });
  const channel = await prisma.channel.findFirst({
    where: accessibleChannelWhere(userId, input.channelId),
  });
  if (!channel && !frozen) throw new Error("NOVEL_CHANNEL_NOT_FOUND");
  const configuredModel = await prisma.providerModel.findFirst({
    where: { channelId: input.channelId, modelId: input.model, selected: true },
  });
  if (!configuredModel && !frozen) throw new Error("NOVEL_MODEL_NOT_CONFIGURED");
  if (
    !frozen && channel && !isProductionTextProtocol(channel.protocol)
  ) {
    throw new Error(`NOVEL_PROTOCOL_NOT_SUPPORTED:${channel.protocol}`);
  }
  const apiKeys = frozen?.apiKeys ?? parseApiKeys(channel!.encryptedApiKeys);
  if (!apiKeys.length) throw new Error("NOVEL_CHANNEL_API_KEY_MISSING");
  const runtimeSettings = await loadUserRuntimeSettings(userId);
  const [characterLibrary, locationLibrary, propLibrary] = await Promise.all([
    listNovelCharacters(userId, input.projectId),
    listNovelLocations(userId, input.projectId),
    listProductionProps(userId, input.projectId),
  ]);
  if (!characterLibrary || !locationLibrary || !propLibrary)
    throw new Error("NOVEL_PROJECT_NOT_FOUND");

  const locale = input.locale ?? "zh";
  const provider = {
    protocol: frozen?.protocol ?? channel!.protocol,
    baseUrl: frozen?.baseUrl ?? channel!.baseUrl,
    billing: { userId, projectId: input.projectId, episodeId: input.episodeId },
    channelId: input.channelId,
    apiKeys,
    model: input.model,
    temperature: 0.2,
    ...structuredRequestOptions(runtimeSettings),
    structuredOutputMode: supportsStoredStructuredOutputs(
      configuredModel?.capabilitiesJson ?? "{}",
    )
      ? ("json_schema" as const)
      : ("json_object" as const),
    ...frozen,
  };
  const chunks = chunkSource(sourceText);
  const jobs = chunks.flatMap((chunk) => [
    { kind: "characters" as const, chunk },
    { kind: "assets" as const, chunk },
  ]);
  const analysis = await mapSourceTasks(jobs, sourceAnalysisConcurrency(), async (job) => {
    await callbacks?.assertActive();
    const { chunk } = job;
    const sourceRange = { start: chunk.start, end: chunk.end };
    const targetId = `${input.episodeId}:${chunk.start}:${chunk.end}`;
    const requestId = randomUUID();
    if (job.kind === "characters") {
      const relevantCharacters = characterLibrary.filter((character) =>
        chunk.text.includes(character.name) || character.aliases.some((alias) => chunk.text.includes(alias)),
      );
      const requestInput = { episodeId: input.episodeId, sourceRange, sourceText: chunk.text, characterLibrary: relevantCharacters };
      const result = await trackWorkflowRequest({
        recordRequest: callbacks?.recordRequest,
        request: { requestId, requestType: "novel_character_analysis_chunk", targetType: "episode_characters_chunk", targetId,
          provider: input.channelId, model: input.model,
          inputHash: sourceFingerprint({ sourceText: chunk.text, sourceRange, characterLibrary: relevantCharacters, model: input.model, channel: input.channelId }),
          input: requestInput },
        execute: async () => {
          const response = await requestOpenAiStructured({
            ...provider,
            prompt: renderPrompt({ id: PROMPT_IDS.STORY_CHARACTER_ANALYSIS, locale,
              variables: { source_text: chunk.text, character_library: JSON.stringify(relevantCharacters) } }),
            schema: characterAnalysisSchema,
          });
          const data = normalizeCharacterAnalysisEvidence(response.data, chunk.text);
          await callbacks?.persistArtifact?.("prompt.trace", requestId, response.trace);
          return { result: { ...response, data }, artifactRefs: [`analysis.characters:${input.episodeId}`, `prompt.trace:${requestId}`] };
        },
      });
      return { kind: job.kind, data: result.data.characters, trace: result.trace };
    }

    const relevantLocations = locationLibrary.filter((location) => chunk.text.includes(location.name));
    const relevantProps = propLibrary.filter((prop) => chunk.text.includes(prop.name));
    const requestInput = { episodeId: input.episodeId, sourceRange, sourceText: chunk.text,
      locationLibrary: relevantLocations, propLibrary: relevantProps };
    const result = await trackWorkflowRequest({
      recordRequest: callbacks?.recordRequest,
      request: { requestId, requestType: "novel_location_prop_analysis_chunk", targetType: "episode_locations_props_chunk", targetId,
        provider: input.channelId, model: input.model,
        inputHash: sourceFingerprint({ sourceText: chunk.text, sourceRange, locationLibrary: relevantLocations, propLibrary: relevantProps, model: input.model, channel: input.channelId }),
        input: requestInput },
      execute: async () => {
        const response = await requestOpenAiStructured({
          ...provider,
          prompt: renderPrompt({ id: PROMPT_IDS.STORY_LOCATION_PROP_ANALYSIS, locale,
            variables: { source_text: chunk.text, location_library: JSON.stringify(relevantLocations), prop_library: JSON.stringify(relevantProps) } }),
          schema: locationPropAnalysisSchema,
        });
        const data = normalizeLocationPropAnalysisEvidence(response.data, chunk.text);
        await callbacks?.persistArtifact?.("prompt.trace", requestId, response.trace);
        return { result: { ...response, data }, artifactRefs: [`analysis.locations:${input.episodeId}`, `analysis.props:${input.episodeId}`, `prompt.trace:${requestId}`] };
      },
    });
    return { kind: job.kind, data: result.data, trace: result.trace };
  });

  const characterChunks = analysis.filter((item): item is Extract<typeof item, { kind: "characters" }> => item.kind === "characters");
  const assetChunks = analysis.filter((item): item is Extract<typeof item, { kind: "assets" }> => item.kind === "assets");
  const characters = mergeCharacterAnalysis(characterChunks.map((item) => item.data));
  const locations = mergeSummaryAnalysis(assetChunks.map((item) => item.data.locations));
  const props = mergeSummaryAnalysis(assetChunks.map((item) => item.data.props));
  const characterTrace = characterChunks[0]?.trace;
  const assetTrace = assetChunks[0]?.trace;
  if (!characterTrace || !assetTrace) throw new Error("NOVEL_ANALYSIS_INCOMPLETE");
  await callbacks?.onCharacters(characters, characterTrace);
  await callbacks?.onAssets({ locations, props }, assetTrace);
  return {
    characters,
    locations,
    props,
    promptTraces: analysis.map((item) => item.trace),
  } satisfies NovelParseOutput;
}

function mergeCharacterAnalysis(groups: Array<Array<NovelParseOutput["characters"][number]>>) {
  const merged = new Map<string, NovelParseOutput["characters"][number]>();
  for (const group of groups) for (const item of group) {
    const previous = merged.get(item.name);
    if (!previous) {
      merged.set(item.name, { ...item, aliases: [...new Set(item.aliases ?? [])], evidence: [...new Set(item.evidence)].slice(0, 12) });
      continue;
    }
    merged.set(item.name, {
      ...previous,
      ...item,
      aliases: [...new Set([...(previous.aliases ?? []), ...(item.aliases ?? [])])],
      profile: { ...(previous.profile ?? {}), ...(item.profile ?? {}) },
      introduction: mergeCanonicalSummary(previous.introduction, item.introduction),
      evidence: [...new Set([...previous.evidence, ...item.evidence])].slice(0, 12),
    });
  }
  return [...merged.values()];
}

function mergeSummaryAnalysis<T extends { name: string; summary?: string | null; evidence: string[] }>(groups: Array<T[]>) {
  const merged = new Map<string, T>();
  for (const group of groups) for (const item of group) {
    const previous = merged.get(item.name);
    merged.set(item.name, previous ? {
      ...previous,
      ...item,
      summary: mergeCanonicalSummary(previous.summary, item.summary),
      evidence: [...new Set([...previous.evidence, ...item.evidence])].slice(0, 12),
    } : { ...item, evidence: [...new Set(item.evidence)].slice(0, 12) });
  }
  return [...merged.values()];
}

function parseApiKeys(value: string) {
  try {
    const keys = JSON.parse(decryptSecret(value)) as unknown;
    return Array.isArray(keys)
      ? keys
          .filter(
            (key): key is string =>
              typeof key === "string" && Boolean(key.trim()),
          )
          .map((key) => key.trim())
      : [];
  } catch {
    return [];
  }
}
