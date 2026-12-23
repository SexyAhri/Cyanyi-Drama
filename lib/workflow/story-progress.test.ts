import { beforeEach, describe, expect, it, vi } from "vitest";

import { makePackage, phaseResponses } from "@/lib/production/story-package-test-fixture";
import { readStoryProgress, renderStoryProgress } from "./story-progress";

const db = vi.hoisted(() => ({
  workflowRun: { findFirst: vi.fn() },
  productionDeliverable: { findFirst: vi.fn() },
}));
vi.mock("@/lib/server/prisma", () => ({ prisma: db }));

const saved = (data: unknown, index: number) => ({
  refId: `ref-${index}`,
  payload: { data, trace: { prompt: "private" }, input: { model: "private" } },
});

describe("completed story progress", () => {
  const phases = phaseResponses(makePackage()).map((data, index) => ({
    ...saved(data, index), artifactType: "story-package.phase",
  }));
  const completed = {
    artifactType: "story-package.completed", refId: "run",
    payload: { deliverable: { id: "book" }, data: { title: "private" } },
  };
  const run = {
    workflowType: "story-package-generation", status: "succeeded", artifacts: [...phases, completed],
    events: [], queuedAt: new Date(0), stepAttempts: [],
  };
  const read = () => readStoryProgress("owner", "project", "run");
  const original = renderStoryProgress(phases, [], "zh");
  beforeEach(() => {
    db.workflowRun.findFirst.mockReset().mockResolvedValue(run);
    db.productionDeliverable.findFirst.mockReset();
  });

  it("shows an incomplete first script but prefers the validated phase when a retry succeeds", async () => {
    const draft = { ...saved({ firstEpisode: { title: "待修正", scenes: [
      { sceneNumber: 1, location: "后院", action: "阿青拿起扳手。", dialogue: [{ speaker: "", line: "还给我！" }] },
    ] } }, 55), artifactType: "story-package.episode.draft" };
    db.workflowRun.findFirst.mockResolvedValueOnce({ ...run, status: "failed", artifacts: [draft] });
    const partial = await read();
    expect(partial?.sections[0]).toMatchObject({ id: "episode", items: [{ text: expect.stringContaining("还给我！") }] });
    db.workflowRun.findFirst.mockResolvedValueOnce({ ...run, status: "running", artifacts: [...phases, draft] });
    expect((await read())?.sections.find(section => section.id === "episode"))
      .toEqual(original.sections.find(section => section.id === "episode"));
  });

  it("uses only the linked story bible's final episode and designs without mutating checkpoints", async () => {
    const story = makePackage();
    const scene = story.firstEpisode.scenes[0];
    scene.durationSeconds = 20;
    scene.productionDesign!.motionBeats[0].endSecond = 20;
    scene.productionDesign!.motionBeats[0].camera = "定格在零件上";
    db.productionDeliverable.findFirst.mockResolvedValue({
      payload: { setup: "private", storyPackage: { ...story, title: "private" } },
    });
    const result = await read();
    expect(db.workflowRun.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        id: "run", userId: "owner", projectId: "project", project: { userId: "owner" },
        workflowType: { in: ["story-package-generation", "original-episode-generation"] },
      },
    }));
    expect(db.productionDeliverable.findFirst).toHaveBeenCalledWith({
      where: { id: "book", userId: "owner", projectId: "project", deliverableType: "story_bible" },
      select: { payload: true },
    });
    expect(result!.sections.slice(0, -2)).toEqual(original.sections.slice(0, -2));
    expect(result!.sections.at(-2)!.items[0].text).toContain("20 秒");
    expect(result!.sections.at(-1)!.items[0].text).toContain("0–20 秒 · 检查并放下零件 · 定格在零件上");
    expect(JSON.stringify(result)).not.toContain("private");
    expect(renderStoryProgress(phases, [], "zh")).toEqual(original);
  });

  it("keeps saved phases if the linked story bible is missing or malformed", async () => {
    db.productionDeliverable.findFirst.mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ payload: { storyPackage: { firstEpisode: { scenes: [{}] } } } });
    expect(await read()).toEqual(original);
    expect(await read()).toEqual(original);
  });

  it("shows the failed phase of the current attempt together with the saved outline", async () => {
    const events = [
      { type: "request_failed", stepId: "story", createdAt: new Date(100), payload: { targetId: "先前失败的阶段" } },
      { type: "request_failed", stepId: "story", createdAt: new Date(300), payload: { targetId: "故事资产名册", error: "private detail" } },
      { type: "request_failed", stepId: "other", createdAt: new Date(310), payload: { targetId: "另一执行步骤" } },
    ];
    const failed = {
      ...run, status: "failed", artifacts: phases.slice(0, 5), events,
      stepAttempts: [{ stepId: "story", startedAt: new Date(200) }],
    };
    db.workflowRun.findFirst.mockResolvedValueOnce(failed);
    const progress = await read();
    expect(progress?.failedPhase).toBe("故事资产名册");
    expect(progress?.sections.find(section => section.id === "outlines")?.items).toHaveLength(20);
    expect(JSON.stringify(progress)).not.toContain("private detail");
    db.workflowRun.findFirst.mockResolvedValueOnce({
      ...failed, stepAttempts: [{ stepId: "story", startedAt: new Date(400) }],
    });
    expect((await read())?.failedPhase).toBeUndefined();
    db.workflowRun.findFirst.mockResolvedValueOnce({ ...failed, queuedAt: new Date(400) });
    expect((await read())?.failedPhase).toBeUndefined();
  });

  it("does not fetch a deliverable for unavailable runs, unfinished runs or missing completion records", async () => {
    db.workflowRun.findFirst.mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ ...run, status: "failed" })
      .mockResolvedValueOnce({ ...run, status: "running", artifacts: phases })
      .mockResolvedValueOnce({ ...run, artifacts: phases });
    expect(await read()).toBeNull();
    for (let i = 0; i < 3; i++) expect(await read()).toEqual(original);
    expect(db.productionDeliverable.findFirst).not.toHaveBeenCalled();
  });
});

describe("saved episode continuation", () => {
  const episode = makePackage().firstEpisode;
  const artifact = (artifactType: string, title: string) => ({
    artifactType, payload: { episode: { ...episode, title }, trace: "private input" },
  });
  const run = {
    workflowType: "original-episode-generation", status: "failed", episode: { episodeNumber: 2 },
    artifacts: [artifact("original.episode.draft", "待修订的稿件")],
  };
  beforeEach(() => {
    db.workflowRun.findFirst.mockReset().mockResolvedValue(run);
    db.productionDeliverable.findFirst.mockReset();
  });

  it("shows only readable fields from this continuation, with a draft warning after failure", async () => {
    const result = await readStoryProgress("owner", "project", "second");
    expect(db.workflowRun.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ id: "second", projectId: "project", userId: "owner", project: { userId: "owner" } }),
      select: expect.objectContaining({
        artifacts: expect.objectContaining({ where: { OR: expect.arrayContaining([{
          step: { runId: "second", stepType: "generate_original_episode" },
          artifactType: { in: ["original.episode", "original.episode.draft"] },
        }]) } }),
      }),
    }));
    expect(result?.sections).toHaveLength(1);
    const section = result!.sections[0];
    expect(section.label).toBe("第 2 集 · 草稿待校对");
    expect(section.items).toHaveLength(episode.scenes.length);
    expect(section.items[0].text).toContain("待修订的稿件");
    expect(section.items[0].text).toContain(episode.scenes[0].action);
    expect(JSON.stringify(result)).not.toContain("private input");
    expect(db.productionDeliverable.findFirst).not.toHaveBeenCalled();
  });

  it("prefers the latest validated script to an even newer draft or unrelated artifact", async () => {
    db.workflowRun.findFirst.mockResolvedValueOnce({
      ...run, status: "running", artifacts: [
        artifact("original.episode", "旧稿"),
        artifact("original.episode", "最新已校验稿"),
        artifact("original.episode.draft", "待修订的稿件"),
        artifact("story-package.phase", "其他内容"),
      ],
    });
    const result = await readStoryProgress("owner", "project", "second", "en");
    expect(result?.sections[0].label).toBe("Episode 2 · Script");
    expect(result?.sections[0].items[0].text).toContain("最新已校验稿");
    expect(JSON.stringify(result)).not.toMatch(/旧稿|待修订的稿件|其他内容/);
  });
});

describe("progressively saved original story", () => {
  const story = makePackage();
  const phases = phaseResponses(story).map(saved);
  const read = (count: number) => renderStoryProgress(phases.slice(0, count), [], "zh").sections;

  it("shows the plan first and extends outlines in episode order without waiting for the script", () => {
    expect(read(0)).toEqual([]);
    const first = read(1);
    expect(first.map(s => s.id)).toEqual(["plan"]);
    const [plan] = first[0].items;
    expect(plan.title).toBe(story.title);
    for (const value of [story.logline, story.backgroundSetting, story.worldRules[0].rule, story.volumes[1].climax])
      expect(plan.text).toContain(value);
    const batch = read(2)[1].items;
    expect(batch).toHaveLength(5);
    expect(batch[0].text).toContain(story.hooks[0].questionRaised);
    expect(batch[0].text).toContain(story.foreshadowing[0].clue);
    const all = read(5)[1].items;
    expect(all).toHaveLength(20);
    expect(all.slice(0, 5)).toEqual(batch);
    expect(all[19].title).toContain("第 20 集");
    expect(all[19].text).toContain(story.reversals[0].reveal);
  });

  it("links clues and reveals across batch boundaries without duplicating earlier outlines", () => {
    const sixth = saved({
      episodeOutlines: [story.episodeOutlines[5]],
      foreshadowing: [{ introducedAt: "第 3 集", clue: "新线索", payoffAt: "第 6 集", payoff: "找出碎片" }],
      reversals: [{ episodeNumber: 4, reveal: "真相浮现" }],
    }, 6);
    const [outlines] = renderStoryProgress([phases[1], sixth, sixth], [], "zh").sections;
    expect(outlines.items).toHaveLength(6);
    expect(outlines.items[2].text.match(/找出碎片/g)).toHaveLength(1);
    expect(outlines.items[3].text).toContain("真相浮现");
  });

  it("upgrades roster entries in place, showing the completed assets on an episode-draft failure", () => {
    const registry = read(6);
    expect(registry.map(s => s.id)).toEqual(["plan", "outlines", "characters", "locations", "props"]);
    const savedAssets = read(9);
    for (const section of savedAssets.slice(2)) {
      const initial = registry.find(s => s.id === section.id)!.items[0];
      expect(section.items).toHaveLength(1);
      const [asset] = section.items;
      expect(asset.id).toBe(initial.id);
      expect(asset.text).toContain(initial.text);
      expect(asset.text).toContain("画面提示词");
      expect(asset.text).toContain("配色");
    }
    const replay = renderStoryProgress([...phases.slice(0, 9), phases[5], phases[2]], [], "zh");
    expect(replay.sections).toEqual(savedAssets);
    expect(JSON.stringify(replay)).not.toContain("private");
  });

  it("keeps all scenes readable when only one design has arrived", () => {
    const draft = read(10);
    expect(draft.at(-1)?.id).toBe("episode");
    const scenes = draft.at(-1)!.items;
    expect(scenes).toHaveLength(6);
    expect(scenes[0].text).toContain("阿青：这是什么？");
    expect(scenes[0].text).toContain("炉火声");
    expect(scenes[0].text).toContain("缓慢前推");
    const more = read(11);
    expect(more.slice(0, -1)).toEqual(draft);
    expect(more.at(-1)?.items).toHaveLength(1);
    const design = more.at(-1)!.items[0];
    expect(design.title).toContain("第 1 场");
    expect(design.text).toContain("0–3 秒：阿青从炉旁站起");
    expect(design.text).toContain("阿青说：“这是什么？”");
    expect(design.text).toContain("50mm");
    expect(design.text).toContain("检查并放下零件");
  });

  it("shows the performance once, with short time labels and untouched dialogue", () => {
    const design = {
      videoPrompt: [
        "参考图槽位（待绑定）: 图片 1（角色参考：阿青）",
        "0至2.591秒：近景，阿青抬头。",
        "按表演顺序配音，不显示字幕",
        "第1句【阿青】“等2.591至6.909秒。”",
      ].join("\n"),
      productionDesign: {
        motionBeats: [{ startSecond: 0, endSecond: 2.591, action: "阿青抬头", camera: "近景" }],
        sfxCues: [{ startSecond: 2.591, endSecond: 6.909, description: "纸页翻动" }],
        vfxCues: [{ atSecond: 6.909, description: "烛光闪过" }],
      },
    };
    const [section] = renderStoryProgress([saved(design, 1)], [], "zh").sections;
    const { text } = section.items[0];
    expect(text).toContain("0–2.6 秒：近景，阿青抬头。");
    expect(text).toContain("2.6–6.9 秒 · 纸页翻动");
    expect(text).toContain("6.9 秒 · 烛光闪过");
    expect(text).toContain("阿青：“等2.591至6.909秒。”");
    expect(text.match(/阿青抬头/g)).toHaveLength(1);
    expect(text).not.toMatch(/参考图槽位|第1句|按表演顺序配音/);
    expect(design.videoPrompt).toContain("参考图槽位");
  });

  it("keeps an English scene readable before the other design fields arrive", () => {
    const videoPrompt = "Reference slots (awaiting binding): Image 1 (character reference: Lin)\n0.000 to 3.456 seconds: Lin turns.\nLine 1 [Lin] “Wait.”";
    const [section] = renderStoryProgress([saved({ videoPrompt }, 1)], [], "en").sections;
    expect(section.items[0].text).toBe("Video prompt  0–3.5s: Lin turns.\nLin: “Wait.”");
  });

  it("uses saved request identities for nonconsecutive retries and replaces only matching scenes", () => {
    const artifacts = [
      phases[9], saved({ videoPrompt: "old" }, 10), saved({ videoPrompt: "third" }, 11),
      saved({ videoPrompt: "new" }, 12),
    ];
    const events = [
      { payload: { targetId: "场次视听设计 6", inputHash: "ref-10" } },
      { payload: { targetId: "Scene design 3", inputHash: "ref-11" } },
      { payload: { targetId: "场次视听设计 6", requestId: "story-package:ref-12" } },
    ];
    const designs = renderStoryProgress(artifacts, events, "en").sections[1];
    expect(designs.items.map(item => item.title)).toEqual(["Scene 3 · 修理铺场次 3", "Scene 6 · 修理铺场次 6"]);
    expect(designs.items[1].text).toContain("Video prompt");
    expect(designs.items[1].text).toContain("new");
    expect(designs.items[1].text).not.toContain("old");
  });

  it("shows older combined drafts and keeps malformed or unrecognized fields out of previews", () => {
    const artifacts = [
      { refId: null, payload: null },
      saved({ firstEpisode: story.firstEpisode, unrecognized: "private" }, 1),
      saved({ data: {}, trace: { prompt: "private" }, characters: [{ name: "A", role: { key: "private" }, storyFunction: "protagonist" }] }, 2),
    ];
    const result = renderStoryProgress(artifacts, [], "en");
    expect(result.sections.map(section => section.id)).toEqual(["characters", "episode", "designs"]);
    expect(result.sections[2].items).toHaveLength(6);
    expect(JSON.stringify(result)).not.toMatch(/private|\[object Object\]/);
  });
});
