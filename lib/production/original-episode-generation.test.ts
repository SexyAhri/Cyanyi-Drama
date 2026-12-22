import { beforeEach, describe, expect, it, vi } from "vitest";
import type { z } from "zod";
import type { StructuredValidationIssue } from "@/lib/llm/structured-output";
import type { SourceTaskHooks } from "@/lib/episodes/long-source";
import type { StoryPackage } from "./story-package-contract";

const mocks = vi.hoisted(() => ({
  episode: vi.fn(), previous: vi.fn(), packages: vi.fn(), request: vi.fn(), provider: vi.fn(),
  assets: vi.fn(), transaction: vi.fn(),
}));
vi.mock("@/lib/server/prisma", () => ({ prisma: {
  episode: { findFirst: mocks.episode, findUnique: mocks.previous },
  productionDeliverable: { findMany: mocks.packages },
  novelCharacter: { findMany: mocks.assets }, novelLocation: { findMany: mocks.assets }, novelProp: { findMany: mocks.assets },
  $transaction: mocks.transaction,
} }));
vi.mock("@/lib/llm/openai-structured", () => ({ requestOpenAiStructured: mocks.request }));
vi.mock("@/lib/episodes/provider", () => ({ resolveEpisodeTextProvider: mocks.provider }));

import { generateOriginalEpisode } from "./original-episode-generation";
import { normalizeOriginalEpisode } from "./original-episode-contract";
import { StoryPackageFirstEpisodeSchema } from "./story-package-contract";
import { makePackage } from "./story-package-test-fixture";

const input = { userId: "user", projectId: "project", episodeId: "episode-2", channelId: "channel", model: "fixture", locale: "zh" as const, workflowId: "workflow" };
type EpisodeOutput = { episode: StoryPackage["firstEpisode"] };
type EpisodeRequest = { schema: z.ZodType<EpisodeOutput>; validate: (value: EpisodeOutput) => StructuredValidationIssue[]; prompt: { text: string } };
const hooks = (cached?: EpisodeOutput): SourceTaskHooks => ({
  assertActive: vi.fn(async () => {}),
  loadArtifact: vi.fn(async (type: string) => type === "original.episode" ? cached ?? null : null),
  persistArtifact: vi.fn(async () => {}),
});
function setStory(story: StoryPackage, storyIdea = "") {
  mocks.packages.mockResolvedValue([{ id: "package", version: 1, payload: { packageFormat: "cyanyi-story-package-v1", adoption: { episodeIds: [input.episodeId] }, storyPackage: story, setup: { storyIdea } } }]);
}
async function inspectRequest(instructions?: string, cache?: EpisodeOutput) {
  await expect(generateOriginalEpisode({ ...input, instructions }, hooks(cache))).rejects.toThrow("STOP_AT_REQUEST");
  expect(mocks.request).toHaveBeenCalledTimes(1);
  expect(mocks.transaction).not.toHaveBeenCalled();
  return mocks.request.mock.calls[0][0] as EpisodeRequest;
}

beforeEach(() => {
  vi.resetAllMocks();
  setStory(makePackage());
  mocks.episode.mockResolvedValue({ id: input.episodeId, episodeNumber: 2, project: { config: { episodeTargetDurationSeconds: 95 } } });
  mocks.previous.mockResolvedValue({ id: "episode-1", name: "前集", novelText: "阿青把旧零件放在炉边。" });
  mocks.provider.mockResolvedValue({ baseUrl: "https://example.invalid", apiKeys: ["fixture"], model: "fixture" });
  // Stop at the provider boundary: these tests exercise real request validation without a model or database write.
  mocks.request.mockRejectedValue(new Error("STOP_AT_REQUEST"));
  mocks.transaction.mockRejectedValue(new Error("STOP_AT_SAVE"));
});

describe("original episode continuation constraints", () => {
  it("recovers omitted continuation cast and bindings before validation and respects explicit cast limits", async () => {
    const story = makePackage();
    story.characters.push({ ...story.characters[0], name: "管事" });
    setStory(story);
    const request = await inspectRequest("本集仅2个人物。");
    const episode = story.firstEpisode;
    const scene = episode.scenes[0];
    scene.dialogue.push({ speaker: "管事", line: "赶快收好。" });
    scene.videoPrompt += "管事说：“赶快收好。”";
    expect(request.validate({ episode })).toEqual([]);
    const normalized = normalizeOriginalEpisode(episode, story, "zh");
    const restored = normalized.scenes[0];
    expect(restored.characters).toEqual(["阿青", "管事"]);
    expect(restored.imageReferenceSlots).toEqual([...scene.imageReferenceSlots, { number: 4, kind: "character", name: "管事" }]);
    expect(restored.videoPrompt).toContain("图片 4（角色参考：管事）");
    expect(restored.dialogue).toEqual(scene.dialogue);
    expect(restored.productionDesign?.acting).toEqual(scene.productionDesign?.acting);
    expect(normalizeOriginalEpisode(normalized, story, "zh")).toEqual(normalized);
    expect(scene.characters).toEqual(["阿青"]);
    expect(request.validate({ episode: { ...episode, scenes: [episode.scenes[1], ...episode.scenes.slice(1)] } }))
      .toContainEqual(expect.objectContaining({ code: "story_constraint_mismatch", message: expect.stringContaining("characterCount: expected 2, received 1") }));
  });

  it("keeps a guest line without inventing an asset or aliasing it to another character", async () => {
    const story = makePackage();
    const request = await inspectRequest();
    const episode = story.firstEpisode;
    episode.scenes[0].dialogue[0].speaker = "未知人物";
    expect(request.validate({ episode })).toEqual([]);
    const scene = normalizeOriginalEpisode(episode, story, "zh").scenes[0];
    expect(scene.characters).toEqual(["阿青"]);
    expect(scene.imageReferenceSlots).toEqual(episode.scenes[0].imageReferenceSlots);
  });

  it("validates the project duration target and frozen continuity for new continuations", async () => {
    const request = await inspectRequest();
    const episode = makePackage().firstEpisode;
    expect(request.validate({ episode })).toEqual([]);
    expect(request.validate({ episode: { ...episode, scenes: episode.scenes.slice(0, 3) } })).toEqual([]);
    expect(request.validate({ episode: { ...episode, targetDurationSeconds: 120 } })).toEqual([]);
    episode.scenes[0].productionDesign!.startState.hands = "双手已空";
    expect(request.validate({ episode })).toEqual([]);
    expect(request.prompt.text).not.toContain("productionDesign.startState 必须逐项等于");
    expect(request.prompt.text).toContain("每拍以 2–6 秒为主");
    expect(request.prompt.text).toContain("action 和 camera 不写对白原文或复述");
    expect(request.prompt.text).toContain("对白只写在 dialogue");
    expect(request.prompt.text).not.toContain("videoPrompt 按说话人和顺序保留每句对白原文");
  });

  it.each(["zh", "en"] as const)("derives unique bindings and one ordered ledger for continuations (%s)", async (locale) => {
    const story = makePackage();
    story.characters.push({ ...story.characters[0], name: "程五娘" });
    setStory(story);
    const scene = story.firstEpisode.scenes[0];
    scene.dialogue = [
      { speaker: "程五娘", line: "检查" },
      { speaker: "阿青", line: "这牌是谁批的？" },
      { speaker: "程五娘", line: "检查" },
    ];
    scene.videoPrompt += "阿青说：“检查”";
    scene.imageReferenceSlots.push(...scene.imageReferenceSlots);
    const task = hooks();
    mocks.request.mockImplementationOnce(async ({ schema, validate }: EpisodeRequest) => {
      const data = schema.parse({ episode: story.firstEpisode });
      expect(data.episode.scenes[0]).not.toHaveProperty("videoPrompt");
      expect(data.episode.scenes[0]).not.toHaveProperty("imageReferenceSlots");
      expect(validate(data)).toEqual([]);
      return { data };
    });
    await expect(generateOriginalEpisode({ ...input, locale }, task)).rejects.toThrow("STOP_AT_SAVE");
    const saved = vi.mocked(task.persistArtifact).mock.calls.find(([type]) => type === "original.episode")![2] as EpisodeOutput;
    const first = StoryPackageFirstEpisodeSchema.shape.firstEpisode.parse(saved.episode).scenes[0];
    expect(first.characters).toEqual(["阿青", "程五娘"]);
    expect(first.dialogue).toEqual(scene.dialogue);
    expect(first.imageReferenceSlots.map(slot => [slot.number, slot.name])).toEqual([[1, "阿青"], [2, "程五娘"], [3, "旧零件"], [4, "修理铺"]]);
    expect(first.videoPrompt).toContain(locale === "zh"
      ? "第1句【程五娘】“检查”\n第2句【阿青】“这牌是谁批的？”\n第3句【程五娘】“检查”"
      : "Line 1 [程五娘] “检查”\nLine 2 [阿青] “这牌是谁批的？”\nLine 3 [程五娘] “检查”");
    expect(first.videoPrompt).not.toContain("阿青说");
  });

  it("uses an outline location without a sheet instead of forcing a reference to the previous room", async () => {
    const story = makePackage();
    story.episodeOutlines[1].summary = "阿青到外门杂货铺买零件。";
    setStory(story);
    const episode = story.firstEpisode;
    episode.scenes[1].location = "外门杂货铺";
    const task = hooks();
    mocks.request.mockImplementationOnce(async ({ schema, validate }: EpisodeRequest) => {
      const data = schema.parse({ episode });
      expect(validate(data)).toEqual([]);
      const unknown = structuredClone(data);
      unknown.episode.scenes[1].location = "新编的地点";
      expect(validate(unknown)).toEqual([]);
      return { data };
    });
    await expect(generateOriginalEpisode(input, task)).rejects.toThrow("STOP_AT_SAVE");
    const saved = vi.mocked(task.persistArtifact).mock.calls[0][2] as EpisodeOutput;
    const scene = saved.episode.scenes[1];
    expect(scene.location).toBe("外门杂货铺");
    expect(scene.videoPrompt).toContain("外门杂货铺");
    expect(scene.imageReferenceSlots.map(slot => slot.kind)).toEqual(["character", "prop"]);
    expect(saved.episode.scenes[0].imageReferenceSlots.at(-1)).toMatchObject({ name: "修理铺" });
  });

  it("preserves a readable draft after failed validation without adopting or caching it as approved", async () => {
    const episode = makePackage().firstEpisode;
    episode.scenes[0].dialogue[0].speaker = "送药人";
    const task = hooks();
    mocks.request.mockImplementationOnce(async ({ schema, validate }: EpisodeRequest) => {
      const data = schema.parse({ episode });
      expect(validate(data)).toContainEqual(expect.objectContaining({ code: "story_constraint_mismatch" }));
      throw new Error("MODEL_CORRECTION_FAILED");
    });
    await expect(generateOriginalEpisode({ ...input, instructions: "本集仅1个人物。" }, task)).rejects.toThrow("MODEL_CORRECTION_FAILED");
    expect(task.persistArtifact).toHaveBeenCalledTimes(1);
    expect(task.persistArtifact).toHaveBeenCalledWith("original.episode.draft", expect.any(String), {
      episode: expect.objectContaining({ scenes: expect.arrayContaining([expect.objectContaining({ dialogue: episode.scenes[0].dialogue })]) }),
    });
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it("retains the original words in a preview if a speaker is missing before semantic validation", async () => {
    const task = hooks();
    mocks.request.mockImplementationOnce(async ({ schema, normalizeRaw }) => {
      const value = normalizeRaw({ episode: { scenes: [
        { location: "修理铺", action: "阿青走进屋里。", dialogue: ["别动那个开关！"] },
      ] } });
      expect(schema.safeParse(value).success).toBe(false);
      throw new Error("CORRECTION_UNAVAILABLE");
    });
    await expect(generateOriginalEpisode(input, task)).rejects.toThrow("CORRECTION_UNAVAILABLE");
    expect(task.persistArtifact).toHaveBeenCalledWith("original.episode.draft", expect.any(String), {
      episode: expect.objectContaining({ scenes: [expect.objectContaining({
        sceneNumber: 1, action: "阿青走进屋里。", dialogue: [{ speaker: "", line: "别动那个开关！" }],
      })] }),
    });
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it("repairs only the failed scene with the same context and ignores drafts after a restart or source change", async () => {
    const task = hooks();
    const stored = new Map<string, unknown>();
    task.persistArtifact = async (type, key, value) => { stored.set(type + key, value); };
    task.loadArtifact = async (type, key) => stored.get(type + key) ?? null;
    const scenes = [
      { location: "修理铺", action: "阿青走进屋里。" },
      { location: "修理铺", action: "灯灭了。", dialogue: ["别动那个开关！"] },
      { location: "修理铺", action: "阿青拿起半只齿轮。" },
    ];
    mocks.request.mockImplementationOnce(async ({ normalizeRaw }) => {
      normalizeRaw({ episode: { scenes } });
      throw new Error("CORRECTION_UNAVAILABLE");
    });
    await expect(generateOriginalEpisode(input, task)).rejects.toThrow("CORRECTION_UNAVAILABLE");
    await expect(generateOriginalEpisode(input, { ...task, reusePreviousResults: false })).rejects.toThrow("STOP_AT_REQUEST");
    expect(mocks.request.mock.calls.at(-1)?.[0].prompt.text).not.toContain("savedScenes");
    mocks.previous.mockResolvedValueOnce({ id: "episode-1", name: "前集", novelText: "另一段前文" });
    await expect(generateOriginalEpisode(input, task)).rejects.toThrow("STOP_AT_REQUEST");
    expect(mocks.request.mock.calls.at(-1)?.[0].prompt.text).not.toContain("savedScenes");
    mocks.request.mockImplementationOnce(async ({ schema, validate, normalizeRaw, prompt }) => {
      expect(prompt.text).toContain("只返回第 2 场");
      const data = schema.parse(normalizeRaw({ scenes: [
        { ...scenes[1], dialogue: [{ speaker: "阿青", line: "别动那个开关！" }] },
      ] }));
      expect(validate(data)).toEqual([]);
      expect(data.episode.scenes.map((s: { action: string }) => s.action)).toEqual(scenes.map(s => s.action));
      return { data };
    });
    await expect(generateOriginalEpisode(input, task)).rejects.toThrow("STOP_AT_SAVE");
    await expect(generateOriginalEpisode(input, task)).rejects.toThrow("STOP_AT_SAVE");
    expect(mocks.request).toHaveBeenCalledTimes(4);
  });

  it("saves the canonical scene opening even when the model never repeats it", async () => {
    const episode = makePackage().firstEpisode;
    const taskHooks = hooks();
    mocks.request.mockImplementationOnce(async ({ schema, validate }: EpisodeRequest) => {
      const data = schema.parse({ episode: { ...episode, scenes: episode.scenes.map(scene => ({
        ...scene, opening: scene.continuity?.startState.body,
      })) } });
      expect(data.episode.scenes[0]).not.toHaveProperty("productionDesign");
      expect(validate(data)).toEqual([]);
      return { data };
    });
    await expect(generateOriginalEpisode(input, taskHooks)).rejects.toThrow("STOP_AT_SAVE");
    expect(taskHooks.persistArtifact).toHaveBeenCalledWith("original.episode", expect.any(String), {
      episode: expect.objectContaining({ scenes: episode.scenes.map(scene => expect.objectContaining({
        shotCues: expect.objectContaining({ opening: scene.continuity?.startState.body }),
      })) }),
    });
  });

  it("honors the first-episode-only scene setting even when the second episode reuses one location", async () => {
    const story = makePackage();
    story.productionConstraints = { sceneCount: 1, locationCount: 1, targetDurationSeconds: 90 };
    setStory(story, "第1集共1场，后续按故事发展。");
    const request = await inspectRequest();
    expect(request.prompt.text).toContain("按剧情自然分场");
    expect(request.prompt.text).toContain("cutBefore");
    expect(request.validate({ episode: { ...story.firstEpisode, scenes: story.firstEpisode.scenes.slice(0, 3) } })).toEqual([]);
    expect(story.productionConstraints.sceneCount).toBe(1);
  });

  it("retains explicit per-episode scene limits and gives the frozen duration priority over project settings", async () => {
    const story = makePackage();
    story.productionConstraints = { sceneCount: 2, characterCount: 1, locationCount: 1, targetDurationSeconds: 30 };
    setStory(story, "每集恰好两场。");
    const request = await inspectRequest();
    const episode = { ...story.firstEpisode, targetDurationSeconds: 30, scenes: story.firstEpisode.scenes.slice(0, 2) };
    expect(request.validate({ episode })).toEqual([]);
    expect(request.validate({ episode: { ...episode, scenes: episode.scenes.slice(0, 1) } })).toContainEqual(expect.objectContaining({ code: "story_constraint_mismatch", path: "episode.scenes" }));
    expect(request.prompt.text).toMatch(/"targetSeconds"\s*:\s*30/);
  });

  it("applies explicit continuation instructions over adopted scene and duration constraints", async () => {
    const story = makePackage();
    story.productionConstraints = { sceneCount: 2, targetDurationSeconds: 30 };
    setStory(story, "每集恰好两场。");
    const request = await inspectRequest("本集恰好三场，时长45秒。");
    const episode = { ...story.firstEpisode, targetDurationSeconds: 45, scenes: story.firstEpisode.scenes.slice(0, 3) };
    expect(request.validate({ episode })).toEqual([]);
    expect(request.prompt.text).toMatch(/"targetSeconds"\s*:\s*45/);
    expect(story.productionConstraints).toEqual({ sceneCount: 2, targetDurationSeconds: 30 });
  });

  it("counts episode appearances independently of the five-character, two-location registry", async () => {
    const story = makePackage();
    story.characters = ["阿青", "乙", "丙", "丁", "戊"].map(name => ({ ...story.characters[0], name }));
    story.locations = ["修理铺", "后院"].map(name => ({ ...story.locations[0], name }));
    story.productionConstraints = { characterCount: 5, locationCount: 2, sceneCount: 2, targetDurationSeconds: 30 };
    setStory(story);
    const request = await inspectRequest("本集仅2个人物，仅1个地点；所有道具作为普通场景道具。");
    const episode = { ...story.firstEpisode, targetDurationSeconds: 30, scenes: story.firstEpisode.scenes.slice(0, 2) };
    for (const scene of episode.scenes) {
      scene.characters = ["阿青", "乙"];
      scene.props = [];
      scene.productionDesign!.acting = scene.characters.map(name => ({ ...scene.productionDesign!.acting[0], name }));
      scene.imageReferenceSlots = [{ number: 1, kind: "character", name: "阿青" }, { number: 2, kind: "character", name: "乙" }, { number: 3, kind: "location", name: "修理铺" }];
    }
    expect(request.validate({ episode })).toEqual([]);
    const extraCharacter = structuredClone(episode);
    extraCharacter.scenes[1].characters.push("丙");
    expect(request.validate({ episode: extraCharacter })).toContainEqual(expect.objectContaining({ code: "story_constraint_mismatch", message: expect.stringContaining("characterCount: expected 2, received 3") }));
    const extraLocation = structuredClone(episode);
    extraLocation.scenes[1].location = "后院";
    expect(request.validate({ episode: extraLocation })).toContainEqual(expect.objectContaining({ code: "story_constraint_mismatch", message: expect.stringContaining("locationCount: expected 1, received 2") }));
    const independentProp = structuredClone(episode);
    independentProp.scenes[0].props.push("旧零件");
    // The compiler now enforces inline props before validation. The action stays intact.
    expect(request.validate({ episode: independentProp })).toEqual([]);
    expect(story.props).toHaveLength(1);
    expect(story.characters).toHaveLength(5);
  });

  it("falls back to the adopted series duration when project settings are absent", async () => {
    mocks.episode.mockResolvedValue({ id: input.episodeId, episodeNumber: 2, project: { config: null } });
    const request = await inspectRequest();
    expect(request.validate({ episode: { ...makePackage().firstEpisode, targetDurationSeconds: 120 } })).toEqual([]);
    expect(request.prompt.text).toMatch(/"targetSeconds"\s*:\s*95/);
  });

  it.each(["duration", "empty"] as const)("does not reuse a cached %s episode that fails current generation requirements", async (kind) => {
    const episode = makePackage().firstEpisode;
    if (kind === "duration") episode.targetDurationSeconds = 120;
    else episode.scenes = [];
    await inspectRequest(undefined, { episode });
  });

  it("reuses a valid continuation and preserves legacy data for saved-source readers", async () => {
    const episode = makePackage().firstEpisode;
    await expect(generateOriginalEpisode(input, hooks({ episode }))).rejects.toThrow("STOP_AT_SAVE");
    expect(mocks.request).not.toHaveBeenCalled();
    for (const scene of episode.scenes) { delete scene.continuity; delete scene.productionDesign; }
    const normalized = normalizeOriginalEpisode(episode, makePackage(), "zh");
    expect(StoryPackageFirstEpisodeSchema.shape.firstEpisode.safeParse(normalized).success).toBe(true);
    expect(normalized.scenes[0].continuity).toBeUndefined();
    expect(normalized.scenes[0].productionDesign).toBeUndefined();
  });

  it("keeps the adopted script when shot storage fails and can write the next episode without visual generation", async () => {
    const story = makePackage();
    const ids = ["episode-2", "episode-3"];
    mocks.packages.mockResolvedValue([{ id: "package", version: 1, payload: {
      packageFormat: "cyanyi-story-package-v1", adoption: { episodeIds: ids }, storyPackage: story,
    } }]);
    let previous = { id: "episode-1", name: "开端", novelText: "阿青离开修理铺。" };
    const saved: string[] = [];
    for (const [index, id] of ids.entries()) {
      const episode = { id, episodeNumber: index + 2, project: { config: { episodeTargetDurationSeconds: 95 } } };
      mocks.episode.mockResolvedValue(episode);
      mocks.previous.mockResolvedValue(previous);
      const tx = {
        episode: {
          findUnique: vi.fn().mockResolvedValueOnce({ ...episode, _count: { clips: 0, voiceLines: 0, mediaTasks: 0 } }).mockResolvedValueOnce(previous),
          update: vi.fn().mockImplementation(({ data }) => { previous = { ...previous, ...data, id }; }),
        },
        productionDeliverable: { findUnique: vi.fn().mockResolvedValue({ status: "approved" }) },
        episodeSourceVersion: { findFirst: vi.fn(), create: vi.fn().mockImplementation(({ data }) => {
          saved.push(data.content);
          return data;
        }) },
      };
      mocks.transaction.mockImplementationOnce(fn => fn(tx)).mockRejectedValueOnce(new Error("shot storage unavailable"));
      mocks.request.mockImplementationOnce(async ({ schema, validate, prompt }: EpisodeRequest) => {
        if (index) expect(prompt.text).toContain("第二集结尾的铜片");
        const data = schema.parse({ episode: {
          title: id, scenes: [{ location: "街角", action: index ? "阿青拿起铜片。" : "第二集结尾的铜片",
            dialogue: [{ speaker: "路人", line: "当心！" }] }],
        } });
        expect(validate(data)).toEqual([]);
        return { data };
      });
      const task = hooks();
      const result = await generateOriginalEpisode({ ...input, episodeId: id, workflowId: "run-" + id }, task);
      expect(result).toMatchObject({ adopted: true, production: "pending" });
      expect(previous.novelText).toBe(saved[index]);
      expect(previous.novelText).toContain("路人：当心！");
      expect(task.persistArtifact).toHaveBeenCalledWith("original.completed", expect.any(String), expect.objectContaining({ adopted: true }));
    }
    expect(mocks.request).toHaveBeenCalledTimes(2);
    expect(mocks.assets).not.toHaveBeenCalled();
  });
});
