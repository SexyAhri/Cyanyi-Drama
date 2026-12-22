import { beforeEach, describe, expect, it, vi } from "vitest";

const listProductionClips = vi.hoisted(() => vi.fn());
const listProductionProps = vi.hoisted(() => vi.fn());
const getStoryboard = vi.hoisted(() => vi.fn());
const saveStoryboard = vi.hoisted(() => vi.fn());
const episodeFindFirst = vi.hoisted(() => vi.fn());
const channelFindMany = vi.hoisted(() => vi.fn());
const storyClipUpdate = vi.hoisted(() => vi.fn());
const voiceLineFindMany = vi.hoisted(() => vi.fn());
const voiceLineDeleteMany = vi.hoisted(() => vi.fn());
const voiceLineCreate = vi.hoisted(() => vi.fn());
const voiceLineUpdate = vi.hoisted(() => vi.fn());

vi.mock("@/lib/production/domain-store", () => ({
  listProductionClips,
  listProductionProps,
}));
vi.mock("./domain-store", () => ({ getStoryboard, saveStoryboard }));
vi.mock("@/lib/server/prisma", () => ({
  prisma: {
    episode: { findFirst: episodeFindFirst },
    channel: { findMany: channelFindMany },
    storyClip: { update: storyClipUpdate },
    voiceLine: { findMany: voiceLineFindMany },
    $transaction: vi.fn(async (callback) =>
      callback({
        voiceLine: {
          findMany: voiceLineFindMany,
          deleteMany: voiceLineDeleteMany,
          create: voiceLineCreate,
          update: voiceLineUpdate,
        },
        storyboardPanel: { updateMany: vi.fn().mockResolvedValue({ count: 0 }) },
      }),
    ),
  },
}));

import {
  buildEpisodeStoryboard,
  buildScreenplayVoiceLines,
  buildSceneStoryboardPanels,
  extractProductionDirectives,
} from "./script-to-storyboard-runtime";
import { buildDirectorScenes } from "./storyboard-scene-contract";

const productionScript = `标题：寒门少年
成片规格：约120秒｜中国水墨动画风格，16:9画幅
全局视听规则：冷调青蓝光影，声音以寒风和配乐营造张力，动作聚焦情感抉择。
场次 01｜预计时长：15 秒｜外景·韩家庄练武场·深冬夜
画面与动作：韩宇双手紧握铁石，猛然发力，铁石缓缓离地。
镜头表达：低角度中景，缓慢向上推镜。
对白/旁白：韩宇：我一定要变强。 旁白：寒夜见证少年的坚持。
声音与氛围：凛冽寒风，铁石摩擦声。
视觉特效：稀薄劲气环绕双臂。`;

const screenplay = {
  clipId: "clip-1",
  originalText: productionScript,
  scenes: [
    {
      sceneNumber: 0,
      heading: { intExt: "EXT", location: "韩家庄练武场", time: "深冬夜" },
      description: "镜头表达：低角度中景，缓慢向上推镜。",
      characters: ["韩宇"],
      content: [
        { type: "action", text: "韩宇双手紧握铁石，猛然发力，铁石缓缓离地。" },
        { type: "dialogue", character: "韩宇", parenthetical: null, lines: "我一定要变强。" },
        { type: "voiceover", character: null, text: "寒夜见证少年的坚持。" },
      ],
    },
  ],
};

const clip = {
  id: "clip-1",
  projectId: "project-1",
  episodeId: "episode-1",
  clipIndex: 0,
  summary: "韩宇举起铁石",
  content: productionScript,
  startText: null,
  endText: null,
  screenplay: JSON.stringify(screenplay),
  characters: ["韩宇"],
  locations: ["韩家庄练武场"],
  props: ["铁石"],
  shotCount: null,
  status: "screenplay_ready",
  shots: [],
  createdAt: "2026-09-02T00:00:00.000Z",
  updatedAt: "2026-09-02T00:00:00.000Z",
};

it("binds each repeated utterance and split fragment to its actual video segment", () => {
  const turns = [
    { type: "dialogue", character: "韩宇", parenthetical: null, lines: "走吗？" },
    { type: "dialogue", character: "小雨", parenthetical: null, lines: "先等等，我还要收拾。" },
    { type: "dialogue", character: "韩宇", parenthetical: null, lines: "走吗？" },
  ];
  const source = { ...clip, screenplay: JSON.stringify({ ...screenplay,
    scenes: [{ ...screenplay.scenes[0], characters: ["韩宇", "小雨"], content: turns }] }) };
  const panels = [
    [{ sourceId: "clip-1:0:0", content: "走吗？" }, { sourceId: "clip-1:0:1", content: "先等等，" }],
    [{ sourceId: "clip-1:0:1", content: "我还要收拾。" }, { sourceId: "clip-1:0:2", content: "走吗？" }],
  ].map((dialogueLedger, index) => ({ id: `p${index}`, clipId: clip.id, sceneNumber: 0,
    panelIndex: index, worldContext: { dialogueLedger } }));
  expect(buildScreenplayVoiceLines([source], panels).map(line => [line.matchedPanelId, line.speaker, line.content]))
    .toEqual([["p0", "韩宇", "走吗？"], ["p0", "小雨", "先等等，"], ["p1", "小雨", "我还要收拾。"], ["p1", "韩宇", "走吗？"]]);
});

beforeEach(() => {
  vi.clearAllMocks();
  channelFindMany.mockResolvedValue([]);
  episodeFindFirst.mockResolvedValue({
    novelText: productionScript,
    project: { config: { artStyle: "chinese-ink" } },
  });
  listProductionClips.mockResolvedValue([clip]);
  listProductionProps.mockResolvedValue([{ name: "铁石" }]);
  getStoryboard.mockResolvedValue(null);
  saveStoryboard.mockImplementation(
    async (
      _userId,
      _projectId,
      _episodeId,
      input: { panels: Array<Record<string, unknown>> },
    ) => ({
      id: "storyboard-1",
      panels: input.panels.map((panel: Record<string, unknown>, index: number) => ({
        ...panel,
        id: `panel-${index}`,
      })),
    }),
  );
  storyClipUpdate.mockResolvedValue({});
  voiceLineFindMany.mockResolvedValue([]);
  voiceLineDeleteMany.mockResolvedValue({ count: 0 });
  voiceLineCreate.mockResolvedValue({});
  voiceLineUpdate.mockResolvedValue({});
});

describe("scene storyboard runtime", () => {
  it("extracts production and audiovisual directives", () => {
    expect(extractProductionDirectives(productionScript)).toEqual({
      productionSpec: "约120秒｜中国水墨动画风格，16:9画幅",
      visualRules: "冷调青蓝光影，声音以寒风和配乐营造张力，动作聚焦情感抉择。",
    });
  });

  it("passes the approved scene time through to the director, independent of line count", () => {
    expect(buildDirectorScenes([clip], [])[0].plannedSeconds).toBe(15);
    const twoScenes = JSON.stringify({ ...screenplay, scenes: [...screenplay.scenes, ...screenplay.scenes] });
    expect(buildDirectorScenes([{ ...clip, screenplay: twoScenes }], []).map(s => s.plannedSeconds))
      .toEqual([undefined, undefined]);
  });

  it("binds props to each visible action during a local replan, excluding speech", () => {
    const local = { ...clip, props: ["信纸与信封", "面"], screenplay: JSON.stringify({ ...screenplay,
      scenes: [{ ...screenplay.scenes[0], content: [
        { type: "action", text: "蒙面的韩宇把刀收回。" },
        { type: "action", text: "韩宇拿起信纸。" },
        { type: "dialogue", character: "韩宇", lines: "铁石呢？" },
      ] }],
    }) };
    const propNames = ["铁石", "信纸与信封", "刀", "面"];
    const [scene] = buildDirectorScenes([local], propNames);
    expect(scene.props).toEqual(["信纸与信封", "面", "刀"]);
    const panels = buildSceneStoryboardPanels([local], {
      artStyle: "水墨", productionSpec: "", visualRules: "", propNames, locale: "zh",
      shotRange: { minDurationSeconds: 1, maxDurationSeconds: 5 },
    });
    expect(panels.map(panel => panel.props)).toEqual([["刀"], ["信纸与信封"]]);
    expect(panels[0].startState.props).not.toContain("信纸");
    for (const panel of panels) {
      expect(panel.worldContext.imageReferenceSlots.filter(slot => slot.kind === "prop").map(slot => slot.name))
        .toEqual(panel.props);
    }
  });

  it("keeps standalone camera directions off the clock on a local replan", () => {
    const local = { ...clip, screenplay: JSON.stringify({ ...screenplay,
      scenes: [{ ...screenplay.scenes[0], content: [
        { type: "action", text: "近景，低机位。" },
        { type: "action", text: "韩宇抬头，侧逆光。" },
        { type: "dialogue", character: "韩宇", parenthetical: null, lines: "起！" },
      ] }],
    }) };
    const [panel] = buildSceneStoryboardPanels([local], {
      artStyle: "水墨", productionSpec: "", visualRules: "", propNames: [], locale: "zh",
    });
    expect(panel.motionBeats).toHaveLength(1);
    expect(panel.motionBeats[0].action).toBe("韩宇抬头。");
    expect(panel.motionBeats[0].camera).toContain("低机位");
    expect(panel.motionBeats[0].camera).toContain("侧逆光");
    expect(panel.lipSyncText).toBe("起！");
  });

  it("groups connected action beats while keeping audio separate from editable prompts", () => {
    const panels = buildSceneStoryboardPanels([clip], {
      artStyle: "中国水墨动画风格",
      productionSpec: "约120秒，16:9",
      visualRules: "冷调青蓝光影",
      propNames: ["铁石"],
      locale: "zh",
    });
    expect(panels).toHaveLength(1);
    const [panel] = panels;
    expect(panel).toMatchObject({
      clipId: "clip-1", clipPanelIndex: 0, panelIndex: 0, sceneNumber: 0,
      locationName: "韩家庄练武场", characters: ["韩宇"], props: ["铁石"],
      durationSeconds: 15, voiceoverText: "寒夜见证少年的坚持。",
      speakingCharacter: "韩宇", lipSyncText: "我一定要变强。",
      phase: "scene", status: "ready", linkedToNextPanel: false,
    });
    expect(panel.motionBeats.map(beat => beat.action)).toEqual([
      "韩宇双手紧握铁石。", "韩宇猛然发力。", "铁石缓缓离地。", "画面停留在韩家庄练武场。",
    ]);
    expect(panel.motionBeats[0].startSecond).toBe(0);
    expect(panel.motionBeats.at(-1)?.endSecond).toBe(15);
    expect(panel.motionBeats.every(beat => beat.endSecond - beat.startSecond <= 6)).toBe(true);
    expect(panel.cameraMove).toContain("缓慢向上推镜");
    expect(panel.startState.hands).toContain("距铁石受力接触点仅数厘米");
    expect(panel.imagePrompt).toContain("低角度中景");
    expect(panel.imagePrompt).toContain("双手悬在面前的铁石上方");
    expect(panel.imagePrompt).not.toMatch(/t=0|起始姿态|缓慢向上推镜|韩宇双手紧握铁石|约120秒/);
    expect(panel.videoPrompt).toMatch(/^0–\d+秒/mu);
    expect(panel.videoPrompt).toMatch(/^\d+–15秒/mu);
    expect(panel.videoPrompt).toContain("韩宇猛然发力。");
    expect(panel.videoPrompt).toContain("铁石缓缓离地。");
    expect(panel.videoPrompt).not.toMatch(/参考画面|生成完整|台词|我一定要变强|寒夜见证|凛冽寒风|可见动作：/);
    expect(panel.vfxCues).toEqual([expect.objectContaining({ description: "稀薄劲气环绕双臂。" })]);
    expect(panel.sfxCues).toEqual([expect.objectContaining({ description: "凛冽寒风，铁石摩擦声。" })]);
  });

  it("adapts the same scene to the model and never splits a group across scene boundaries", () => {
    const panels = buildSceneStoryboardPanels([clip, { ...clip, id: "clip-2" }], {
      artStyle: "水墨", productionSpec: "", visualRules: "", propNames: ["铁石"], locale: "zh",
      shotRange: { minDurationSeconds: 4, maxDurationSeconds: 10 },
    });
    expect(panels.map(panel => panel.clipPanelIndex)).toEqual([0, 1, 0, 1]);
    expect(panels.map(panel => panel.panelIndex)).toEqual([0, 1, 2, 3]);
    expect(panels.map(panel => panel.sceneNumber)).toEqual([0, 0, 1, 1]);
    expect(panels.map(panel => panel.linkedToNextPanel)).toEqual([true, false, true, false]);
    expect(panels[1].startState).toEqual(panels[0].endState);
    expect(panels[1].imagePrompt).not.toContain("铁石缓缓离地");
    expect(panels.every(panel => panel.durationSeconds >= 4 && panel.durationSeconds <= 10)).toBe(true);
    expect(panels.reduce((sum, panel) => sum + panel.durationSeconds, 0)).toBe(30);
  });

  it("does not stretch one simple action across an empty 15-second shot", () => {
    const oneActionScript = productionScript.replace(
      "韩宇双手紧握铁石，猛然发力，铁石缓缓离地。",
      "韩宇抬头。",
    );
    const oneActionClip = {
      ...clip,
      content: oneActionScript,
      screenplay: JSON.stringify({
        ...screenplay,
        scenes: [
          {
            ...screenplay.scenes[0],
            content: [{ type: "action", text: "韩宇抬头。" }],
          },
        ],
      }),
    };

    const panels = buildSceneStoryboardPanels([oneActionClip], {
      artStyle: "中国水墨动画风格",
      productionSpec: "约120秒，16:9",
      visualRules: "冷调青蓝光影",
      propNames: ["铁石"],
      locale: "zh",
    });

    expect(panels).toHaveLength(1);
    expect(panels[0]).toMatchObject({
      description: "韩宇抬头。",
      videoPrompt: expect.stringMatching(/0–5秒　.*韩宇抬头。/u),
      durationSeconds: 5,
      linkedToNextPanel: false,
    });
  });

  it("maps screenplay speech to persisted storyboard panels", () => {
    const panels = buildSceneStoryboardPanels([clip], {
      artStyle: "中国水墨动画风格",
      productionSpec: "约120秒，16:9",
      visualRules: "冷调青蓝光影",
      propNames: ["铁石"],
      locale: "zh",
    }).map((panel, index) => ({ ...panel, id: `panel-${index}` }));

    expect(buildScreenplayVoiceLines([clip], panels)).toEqual([
      expect.objectContaining({
        lineIndex: 0,
        speaker: "韩宇",
        content: "我一定要变强。",
        delivery: "dialogue",
        matchedPanelId: "panel-0",
      }),
      expect.objectContaining({
        lineIndex: 1,
        speaker: "旁白",
        content: "寒夜见证少年的坚持。",
        delivery: "voiceover",
        matchedPanelId: "panel-0",
      }),
    ]);
  });

  it("keeps a two-speaker exchange and its ordered voice ledger together", () => {
    const twoSpeakerClip = {
      ...clip,
      screenplay: JSON.stringify({
        ...screenplay,
        scenes: [{
          ...screenplay.scenes[0],
          characters: ["韩宇", "韩子枫"],
          content: [
            screenplay.scenes[0].content[0],
            { type: "dialogue", character: "韩宇", parenthetical: null, lines: "父亲，你回来了。" },
            { type: "dialogue", character: "韩子枫", parenthetical: null, lines: "我回来了。" },
          ],
        }],
      }),
    };
    const panels = buildSceneStoryboardPanels([twoSpeakerClip], {
      artStyle: "中国水墨动画风格",
      productionSpec: "约120秒，16:9",
      visualRules: "冷调青蓝光影",
      propNames: ["铁石"],
      locale: "zh",
    }).map((panel, index) => ({ ...panel, id: `panel-${index}` }));

    expect(panels).toHaveLength(1);
    expect(panels[0]).toMatchObject({ speakingCharacter: null, lipSyncText: null });
    expect(buildScreenplayVoiceLines([twoSpeakerClip], panels).map(line => [line.matchedPanelId, line.speaker, line.content]))
      .toEqual([["panel-0", "韩宇", "父亲，你回来了。"], ["panel-0", "韩子枫", "我回来了。"]]);
  });

  it("splits long speech into separate short lip sync shots", () => {
    const longLine = "我一定要变强，因为只有这样才能保护父亲，也才能查清当年发生的事情。";
    const longClip = {
      ...clip,
      screenplay: JSON.stringify({
        ...screenplay,
        scenes: [{
          ...screenplay.scenes[0],
          content: [
            screenplay.scenes[0].content[0],
            { type: "dialogue", character: "韩宇", parenthetical: null, lines: longLine },
          ],
        }],
      }),
    };
    const panels = buildSceneStoryboardPanels([longClip], {
      shotRange: { minDurationSeconds: 4, maxDurationSeconds: 5 },
      artStyle: "中国水墨动画风格",
      productionSpec: "约120秒，16:9",
      visualRules: "冷调青蓝光影",
      propNames: ["铁石"],
      locale: "zh",
    }).map((panel, index) => ({ ...panel, id: `panel-${index}` }));
    const dialoguePanels = panels.filter((panel) => panel.lipSyncText);
    expect(dialoguePanels.length).toBeGreaterThan(1);
    expect(dialoguePanels.every((panel) => panel.durationSeconds >= 4 && panel.durationSeconds <= 5)).toBe(true);
    expect(dialoguePanels.map((panel) => panel.lipSyncText).join("")).toBe(longLine);
    expect(buildScreenplayVoiceLines([longClip], panels)
      .filter((line) => line.delivery === "dialogue")
      .map((line) => line.matchedPanelId))
      .toEqual(dialoguePanels.map((panel) => panel.id));
  });

  it("persists scene cards without a model request or hard review", async () => {
    const hooks = {
      assertActive: vi.fn().mockResolvedValue(undefined),
      persistArtifact: vi.fn().mockResolvedValue(undefined),
    };
    const result = await buildEpisodeStoryboard(
      "user-1",
      { projectId: "project-1", episodeId: "episode-1", locale: "zh" },
      hooks,
    );

    expect(result).toMatchObject({
      source: "local-production-script",
      clipCount: 1,
      sceneCount: 1,
      panelCount: 1,
      voiceLineCount: 2,
      promptTraces: [],
    });
    expect(saveStoryboard).toHaveBeenCalledWith(
      "user-1",
      "project-1",
      "episode-1",
      expect.objectContaining({ status: "ready", preserveImagePrompts: false, archivePrevious: true }),
    );
    expect(hooks.persistArtifact).toHaveBeenCalledWith(
      "storyboard.scenes",
      "episode-1",
      expect.objectContaining({ sceneCount: 1 }),
    );
    expect(storyClipUpdate).toHaveBeenCalledWith({
      where: { id: "clip-1" },
      data: { status: "storyboard_ready", shotCount: 1 },
    });
    expect(voiceLineCreate).toHaveBeenCalledTimes(2);
    expect(voiceLineCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({
          episodeId: "episode-1",
          speaker: "韩宇",
          content: "我一定要变强。",
          matchedPanelId: "panel-0",
      }),
    });
    expect(voiceLineCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({
          episodeId: "episode-1",
          speaker: "旁白",
          content: "寒夜见证少年的坚持。",
          matchedPanelId: "panel-0",
      }),
    });
  });

  it("selects the project model over the first video option and invalidates stale local plans", async () => {
    channelFindMany.mockResolvedValue([{
      id: "channel", protocol: "autodl-comfyui",
      models: ["minimax_h3_lightx2v_v5_15s", "minimax_h3_lightx2v_v5"].map(modelId => ({
        modelId, modelType: "video", capabilitiesJson: "{}",
      })),
    }]);
    const input = { projectId: "project-1", episodeId: "episode-1" };
    const hooks = { assertActive: async () => {}, persistArtifact: async () => {} };
    const previous = await buildEpisodeStoryboard("user-1", input, hooks);
    expect(previous.panelCount).toBe(1);
    getStoryboard.mockResolvedValue({ sourceHash: previous.sourceHash });
    episodeFindFirst.mockResolvedValue({
      novelText: productionScript,
      project: { config: { artStyle: "chinese-ink", videoModel: "channel::minimax_h3_lightx2v_v5" } },
    });
    const result = await buildEpisodeStoryboard("user-1", input, hooks);
    expect(result.panelCount).toBe(2);
    expect(result.sourceHash).not.toBe(previous.sourceHash);
    expect(saveStoryboard.mock.calls[1][3].preserveImagePrompts).toBe(false);
    const [first, second] = saveStoryboard.mock.calls[1][3].panels;
    expect([first.srtStart, first.srtEnd, second.srtStart, second.srtEnd]).toEqual([
      0, first.durationSeconds, first.durationSeconds, first.durationSeconds + second.durationSeconds,
    ]);
  });
});
