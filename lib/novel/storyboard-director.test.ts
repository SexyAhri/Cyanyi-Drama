import { beforeEach, describe, expect, it, vi } from "vitest";

const request = vi.hoisted(() => vi.fn());
vi.mock("@/lib/llm/openai-structured", () => ({ requestOpenAiStructured: request }));
vi.mock("@/lib/media/storyboard-prompt-design", () => ({
  resolvePromptDesignProvider: vi.fn(async () => ({
    baseUrl: "https://example.invalid", apiKeys: ["test"], model: "test",
  })),
}));

import { directStoryboard } from "./storyboard-director";
import {
  directorShotsGenerationSchema, directorShotsSchema, directorSpeechTiming,
  directorSchemaForRange,
  materializeDirectorShots, validateDirectorShots, directorScenePanels, type DirectorScene,
} from "./storyboard-scene-contract";
import { generateStructuredOutput } from "@/lib/llm/structured-output";
import { speechSeconds } from "@/lib/production/story-shot-plan";

const spoken = "天".repeat(40);
const scene: DirectorScene = {
  id: "scene-1", clipId: "clip-1", sceneNumber: 0,
  heading: { intExt: "EXT", location: "庭院", time: "日" },
  description: "甲站在庭院说话", characters: ["甲"], props: [],
  units: [{
    id: "speech-1", contentIndex: 0, type: "dialogue", text: spoken,
    speaker: "甲", parenthetical: null, actionDesign: null,
  }],
};

function shot(duration = 12) {
  return {
    title: "甲说话", shot_type: "中景", duration_seconds: duration,
    source_unit_ids: ["speech-1"], characters: ["甲"], asset_names: ["甲", "庭院"],
    scene_description: "甲站在庭院", action_description: "甲保持站姿说话",
    camera_move: "固定机位", end_state: "甲站立并闭口",
    speech: { source_id: "speech-1", text: spoken },
    image_prompt: "甲站在庭院，双手垂下", video_prompt: "固定镜头，甲站着开口。",
    productionDesign: {
      photography: {
        camera: "固定", cameraPosition: "平视", focalLength: "50mm", lighting: "日光",
        composition: "中景", depthOfField: "浅景深", colorTone: "自然",
      },
      acting: [{ name: "甲", emotion: "平静", action: "站立说话", expression: "自然" }],
      startState: { body: "甲站立", hands: "垂下", gaze: "前方", screenDirection: "朝右", props: "无" },
      motionBeats: [{ startSecond: 0, endSecond: duration, action: "甲站立说话", camera: "固定" }],
      worldContext: {
        realm: "不适用", technique: "不适用", powerRule: "不适用", environmentScale: "普通庭院", evidence: ["甲站在庭院说话"],
      },
      vfxCues: [], sfxCues: [],
    },
  };
}

beforeEach(() => vi.clearAllMocks());

describe("director production contract regressions", () => {
  it("keeps explicit shot props and fills references from the action without matching fragments", () => {
    const subject = { ...scene, props: ["面", "木盒", "信纸与信封"] };
    const input = shot();
    input.asset_names.push("木盒");
    input.productionDesign.motionBeats[0].action = "蒙面的甲拿出信封。";
    const shots = materializeDirectorShots([input]);
    const suggest = vi.fn();
    expect(validateDirectorShots(subject, shots, suggest)).toEqual([]);
    expect(suggest).not.toHaveBeenCalled();
    const [panel] = directorScenePanels(subject, shots, "zh");
    expect(panel.props).toEqual(["木盒", "信纸与信封"]);
    expect(panel.worldContext.explicitShotProps).toEqual(["木盒"]);
    expect(panel.worldContext.imageReferenceSlots.map(slot => slot.name)).toEqual(["甲", "木盒", "信纸与信封", "庭院"]);
  });

  it("checks stored beats by value even when the database reorders JSON keys", () => {
    const [saved] = materializeDirectorShots([shot()]);
    const design = saved.productionDesign!;
    const { action, camera, endSecond, startSecond } = design.motionBeats[0];
    design.motionBeats = [{ action, camera, endSecond, startSecond }];
    expect(validateDirectorShots(scene, [saved])).toEqual([]);
    design.motionBeats[0].action = "甲放下工具";
    expect(validateDirectorShots(scene, [saved]).join(" ")).toContain("must agree");
  });

  it("moves lens notes onto a performance and rejects an independently timed camera-only beat", () => {
    const draft = shot();
    draft.video_prompt = "中近景，中近景，甲抬眼。";
    draft.productionDesign.motionBeats = [
      { startSecond: 0, endSecond: 4, action: "中近景，甲抬眼，侧逆光", camera: "中近景" },
      { startSecond: 4, endSecond: 12, action: "近景，低机位从门口拍", camera: "近景" },
    ];
    const shots = materializeDirectorShots([draft]);
    expect(shots[0].motion_beats[0]).toMatchObject({ action: "甲抬眼", camera: "中近景，侧逆光" });
    expect(shots[0].video_prompt).toBe("中近景，甲抬眼。");
    expect(validateDirectorShots(scene, shots)).toEqual([expect.stringContaining("camera or lighting alone")]);
    draft.productionDesign.motionBeats[1].action = "门口的灯闪了两下";
    expect(validateDirectorShots(scene, materializeDirectorShots([draft]))).toEqual([]);
  });

  it("keeps fixed durations discrete in generated and restored shots and the review prompt", async () => {
    const shotRange = { minDurationSeconds: 6, maxDurationSeconds: 10, durationOptions: [6, 10] };
    const schema = directorSchemaForRange(shotRange);
    for (const duration of [6, 7, 8, 9, 10])
      expect(schema.safeParse({ shots: [shot(duration)] }).success).toBe(shotRange.durationOptions.includes(duration));
    const stored = directorShotsSchema.parse({ shots: materializeDirectorShots([shot(9)]) });
    expect(validateDirectorShots(scene, stored.shots, undefined, "zh", shotRange))
      .toEqual([expect.stringContaining("unsupported duration_seconds 9")]);
    request.mockImplementation(async ({ prompt, schema, validate }) => {
      const output = prompt.agentId === "production_storyboard-review"
        ? { approved: true, summary: "通过", findings: [] } : { shots: [shot(10)] };
      const data = schema.parse(output);
      expect(validate(data)).toEqual([]);
      return { data, trace: {} };
    });
    await directStoryboard({
      userId: "user-1", channelId: "channel-1", model: "test", scenes: [scene],
      style: "写实", locale: "zh", productionSpec: "", visualRules: "", shotRange, reviewStoryboard: true,
      assets: { characters: [], locations: [], props: [] },
      assertActive: async () => {}, persistArtifact: vi.fn(),
    });
    expect(request).toHaveBeenCalledTimes(2);
    for (const [{ prompt }] of request.mock.calls) {
      expect(prompt.text).toContain("exact values for duration_seconds: 6, 10");
      expect(prompt.text).not.toContain("Aim for 8–10s");
    }
  });

  it("uses model limits for drafts, speech guidance, and scene checkpoint reuse", async () => {
    const shotRange = { minDurationSeconds: 4, maxDurationSeconds: 6 };
    const schema = directorSchemaForRange(shotRange);
    for (const duration of [3, 4.5, 7])
      expect(schema.safeParse({ shots: [shot(duration)] }).success).toBe(false);
    expect(schema.safeParse({ shots: [shot(4)] }).success).toBe(true);
    const timing = directorSpeechTiming(scene, shotRange)[0];
    expect(timing.suggested_fragments.map(item => item.text).join("")).toBe(spoken);
    expect(timing.suggested_fragments.every(item => item.minimum_seconds <= 4)).toBe(true);
    const drafts = new Map<string, unknown>();
    const input = {
      userId: "user-1", channelId: "channel-1", model: "test", scenes: [scene],
      style: "写实", locale: "zh" as const, productionSpec: "", visualRules: "", shotRange,
      assets: { characters: [], locations: [], props: [] },
      assertActive: async () => {},
      persistArtifact: async (type: string, id: string, data: unknown) => { drafts.set(type + id, data); },
      loadArtifact: async (type: string, id: string) => drafts.get(type + id) ?? null,
    };
    request.mockImplementation(async ({ schema, validate }) => {
      const data = schema.parse({ shots: [0, 20].map(at => ({
        ...shot(5), speech: [{ source_id: "speech-1", text: spoken.slice(at, at + 20) }],
      })) });
      expect(validate(data)).toEqual([]);
      return { data, trace: {} };
    });
    await directStoryboard(input);
    expect(request.mock.calls[0][0].prompt.text).toContain("whole seconds in [4, 6]");
    expect(request.mock.calls[0][0].schema.safeParse({ shots: [shot(7)] }).success).toBe(false);
    await directStoryboard(input);
    expect(request).toHaveBeenCalledTimes(1);
    await directStoryboard({ ...input, shotRange: { ...shotRange, maxDurationSeconds: 10 } });
    expect(request).toHaveBeenCalledTimes(2);
    expect(request.mock.calls[1][0].schema.safeParse({ shots: [shot(7)] }).success).toBe(true);
  });
  it("accepts everyday scenes without world rules, acting notes or effects and still checks timing", () => {
    const input = shot();
    const result = directorShotsGenerationSchema.parse({ shots: [{
      ...input,
      productionDesign: {
        startState: { body: "甲站立" },
        motionBeats: input.productionDesign.motionBeats,
        photography: { lighting: "日光" },
      },
    }] });
    const shots = materializeDirectorShots(result.shots);
    expect(validateDirectorShots(scene, shots)).toEqual([]);
    const [panel] = directorScenePanels(scene, shots, "zh");
    expect(panel.worldContext).not.toHaveProperty("realm");
    expect(panel.actingNotes.characters[0].name).toBe("甲");
    expect(panel.actingNotes.characters[0].action).toBe("");
    expect(panel.description).toBe(input.action_description);
    expect(JSON.parse(panel.photographyRules)).toMatchObject({ lighting: "日光", camera: "固定机位" });
    shots[0].duration_seconds = 13;
    expect(validateDirectorShots(scene, shots)).toContain("shots.0: motionBeats must end at the declared duration");
  });
  it("does not assign a shared shot description to actors without individual direction", () => {
    const input = shot();
    const cast = ["甲", "乙"];
    const both = { ...scene, characters: cast };
    const description = "甲开口说话，乙收起手里的伞。";
    const shots = materializeDirectorShots([{
      ...input, characters: cast, action_description: description,
      productionDesign: {
        ...input.productionDesign,
        motionBeats: [{ startSecond: 0, endSecond: 12, action: description, camera: "双人中景" }],
      },
    }]);
    expect(validateDirectorShots(both, shots)).toEqual([]);
    const [panel] = directorScenePanels(both, shots, "zh");
    expect(panel.description).toBe(description);
    expect(panel.motionBeats[0].action).toBe(description);
    expect(panel.actingNotes.characters).toEqual([
      input.productionDesign.acting[0],
      { name: "乙", emotion: "", action: "", expression: "" },
    ]);
  });

  it("keeps a two-person exchange and a repeated reply together with exact turn order", () => {
    const turns = [["甲", "走吗？"], ["乙", "再等一下。"], ["甲", "走吗？"]];
    const exchange = { ...scene, characters: ["甲", "乙"], units: turns.map(([speaker, text], i) =>
      ({ ...scene.units[0], id: `line-${i}`, contentIndex: i, speaker, text })) };
    const segment = shot(10);
    const speech = exchange.units.map(unit => ({ source_id: unit.id, text: unit.text }));
    const shots = materializeDirectorShots([{
      ...segment, speech, characters: exchange.characters, asset_names: ["甲", "乙", "庭院"],
      source_unit_ids: exchange.units.map(unit => unit.id),
      productionDesign: {
        ...segment.productionDesign,
        acting: exchange.characters.map(name => ({ ...segment.productionDesign.acting[0], name })),
        motionBeats: [
          { startSecond: 0, endSecond: 4, action: "甲发问，乙抬头", camera: "中景" },
          { startSecond: 4, endSecond: 10, action: "乙回答，甲再次发问", camera: "反打" },
        ],
      },
    }]);
    expect(validateDirectorShots(exchange, shots)).toEqual([]);
    const [panel] = directorScenePanels(exchange, [{
      ...shots[0], video_prompt: segment.video_prompt + "\n【声音与台词】\n甲：走吗？\n【声音与台词结束】",
    }], "zh");
    expect(panel.motionBeats).toHaveLength(2);
    expect(panel.speakingCharacter).toBeNull();
    expect(panel.lipSyncText).toBeNull();
    expect(panel.worldContext.dialogueLedger.map(line => [line.speaker, line.content])).toEqual(turns);
    expect(panel.videoPrompt).toBe("庭院，日光\n0–4秒　中景，甲发问，乙抬头。\n4–10秒　反打，乙回答，甲再次发问。");
    expect(panel.videoPrompt).not.toMatch(/走吗|再等一下|声音与台词/u);
    expect(panel.subtitleText).toBe(turns.map(([name, content]) => `${name}：${content}`).join("\n"));
    expect(validateDirectorShots(exchange, [{ ...shots[0], speech: [...speech].reverse() }]))
      .toContain("shots.0: dialogue order changed");
    expect(validateDirectorShots(exchange, [{ ...shots[0], speech: speech.slice(0, 2) }]))
      .toContain("speech must exactly cover line-2: 走吗？");
  });

  it("checks director feedback only on request and never rewrites the shot to resolve a review", async () => {
    request.mockImplementation(async ({ prompt, schema, validate }) => {
      const output = prompt.agentId === "production_storyboard-review"
        ? { approved: false, summary: "检查机位", findings: [{ scene_ids: [scene.id], shot_indices: [0],
            severity: "major", issue: "遮挡", suggestion: "调整机位" }] }
        : { shots: [shot()] };
      const data = schema.parse(output);
      expect(validate(data)).toEqual([]);
      return { data, trace: { agentId: prompt.agentId } };
    });
    const input = {
      userId: "user-1", channelId: "channel-1", model: "test", scenes: [scene],
      style: "写实", locale: "zh" as const, productionSpec: "", visualRules: "",
      assets: { characters: [], locations: [], props: [] },
      assertActive: async () => {}, persistArtifact: vi.fn(),
    };
    const first = await directStoryboard({ ...input, targetDurationSeconds: 5 });
    expect(request).toHaveBeenCalledTimes(1);
    expect(input.persistArtifact.mock.calls.filter(([type]) => type === "storyboard.director.scene"))
      .toEqual([["storyboard.director.scene", scene.id, expect.objectContaining({ reviewState: "skipped" })]]);
    expect(first.reviews[0].findings[0].issue).toContain("可能超过目标时长");
    expect(first.approved).toBe(true);
    const second = await directStoryboard({ ...input, reviewStoryboard: true });
    expect(request).toHaveBeenCalledTimes(3);
    expect(second.approved).toBe(false);
    expect(second.panels[0].actingNotes.directorReview?.findings[0].suggestion).toBe("调整机位");
    expect(second.panels[0].videoPrompt).toEqual(first.panels[0].videoPrompt);
  });

  it("generates one production design and derives matching stored compatibility fields", () => {
    const properties = directorShotsGenerationSchema.shape.shots.element.shape;
    expect(properties).not.toHaveProperty("start_state");
    expect(properties).not.toHaveProperty("motion_beats");
    // Older response examples may still include conflicting copies. They are not authoritative.
    const data = directorShotsGenerationSchema.parse({ shots: [{
      ...shot(), start_state: "另一种措辞", motion_beats: [],
    }] });
    const shots = materializeDirectorShots(data.shots);
    expect(validateDirectorShots(scene, shots)).toEqual([]);
    expect(directorShotsSchema.parse({ shots }).shots[0].start_state).toBe("甲站立");
  });

  it("continues rejecting speech that does not fit instead of accepting an invalid plan", () => {
    const shots = materializeDirectorShots([shot(5)]);
    const errors = validateDirectorShots(scene, shots);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("needs at least 9s, declared 5s");
    expect(shots[0].duration_seconds).toBe(5);
  });

  it("provides exact long-line fragments and platform timing without changing whitespace", () => {
    const text = `  ${"天".repeat(140)}，别走！\nKeep this text.  `;
    const timing = directorSpeechTiming({ ...scene, units: [{ ...scene.units[0], text }] });
    expect(timing[0].minimum_seconds).toBeGreaterThan(15);
    expect(timing[0].suggested_fragments.map(fragment => fragment.text).join("")).toBe(text);
    for (const fragment of timing[0].suggested_fragments) {
      expect(fragment.minimum_seconds).toBe(Math.ceil(speechSeconds(fragment.text)));
      expect(fragment.minimum_seconds).toBeLessThanOrEqual(13);
    }
  });

  it("repairs a short speech shot with specific timing feedback and persists a consistent design", async () => {
    request.mockImplementation(async input => {
      const isReview = input.prompt.agentId === "production_storyboard-review";
      const isRepair = input.prompt.agentId === "production_storyboard-repair";
      const output = isReview
        ? { approved: true, summary: "通过", findings: [] }
        : { shots: [shot(isRepair ? 12 : 5)] };
      const parsed = await generateStructuredOutput({
        schema: input.schema, validate: input.validate,
        request: async () => JSON.stringify(output), prompt: input.prompt.text,
        maxCorrectionAttempts: 0,
      });
      return { ...parsed, trace: { agentId: input.prompt.agentId } };
    });
    const persistArtifact = vi.fn<(type: string, refId: string, payload: unknown) => Promise<void>>(async () => {});
    const result = await directStoryboard({
      userId: "user-1", channelId: "channel-1", model: "test", scenes: [scene],
      style: "写实", locale: "zh", productionSpec: "15秒内", visualRules: "自然光",
      assets: { characters: [], locations: [], props: [] },
      assertActive: async () => {}, persistArtifact,
    });
    expect(result.approved).toBe(true);
    expect(request).toHaveBeenCalledTimes(2);
    const generation = request.mock.calls[0][0];
    expect(generation.prompt.text).toContain('"speech_timing"');
    expect(generation.prompt.text).toContain("8–12s");
    expect(generation.prompt.text).toContain("revelation or reversal");
    expect(generation.prompt.text).toContain('"minimum_seconds":9');
    expect(request.mock.calls[1][0].prompt.text).toContain("needs at least 9s, declared 5s");
    expect(result.panels[0]).toMatchObject({
      durationSeconds: 12, lipSyncText: spoken, startState: { body: "甲站立" },
      motionBeats: [{ startSecond: 0, endSecond: 12, action: "甲站立说话", camera: "固定" }],
    });
    const plan = persistArtifact.mock.calls.find(call => call[0] === "storyboard.director.plan");
    expect(plan).toBeDefined();
  });

  it("repairs only the scene with validation errors and retains valid scene results", async () => {
    const scenes = [scene, { ...scene, id: "scene-2", sceneNumber: 1 }];
    const calls: Array<{ agentId: string; sceneId: string | null }> = [];
    request.mockImplementation(async input => {
      const agentId = input.prompt.agentId as string;
      const sceneId = /\"scene\":\{\"id\":\"([^\"]+)\"/.exec(input.prompt.text)?.[1] ?? null;
      calls.push({ agentId, sceneId });
      const isReview = agentId === "production_storyboard-review";
      const isRepair = agentId === "production_storyboard-repair";
      const output = isReview
        ? { approved: true, summary: "通过", findings: [] }
        : { shots: [shot(sceneId === "scene-1" && !isRepair ? 5 : 12)] };
      const parsed = await generateStructuredOutput({
        schema: input.schema, validate: input.validate,
        request: async () => JSON.stringify(output), prompt: input.prompt.text,
        maxCorrectionAttempts: 0,
      });
      return { ...parsed, trace: { agentId, sceneId } };
    });
    const persistArtifact = vi.fn<(type: string, refId: string, payload: unknown) => Promise<void>>(async () => {});

    const result = await directStoryboard({
      userId: "user-1", channelId: "channel-1", model: "test", scenes,
      style: "写实", locale: "zh", productionSpec: "15秒内", visualRules: "自然光",
      assets: { characters: [], locations: [], props: [] },
      assertActive: async () => {}, persistArtifact,
    });

    expect(result.approved).toBe(true);
    expect(calls.filter(call => call.agentId === "production_storyboard-generation")).toHaveLength(2);
    expect(calls.filter(call => call.agentId === "production_storyboard-repair")).toEqual([
      { agentId: "production_storyboard-repair", sceneId: "scene-1" },
    ]);
    expect(result.panels.map(panel => [panel.sceneId, panel.durationSeconds])).toEqual([
      ["scene-1", 12], ["scene-2", 12],
    ]);
    expect(persistArtifact.mock.calls.filter(call => call[0] === "storyboard.director.plan").map(call => call[1]).sort())
      .toEqual(["scene-1", "scene-2"]);
  });
});
