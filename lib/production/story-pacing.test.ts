import { describe, expect, it } from "vitest";
import { makePackage } from "./story-package-test-fixture";
import { compileScriptEpisode, normalizeScriptEpisodeResponse, scriptEpisodeSchema } from "./script-scene";
import { buildShotDrafts } from "./story-package-production";
import { shotRange, speechSeconds, timeMotionBeats, type ShotRange } from "./story-shot-plan";
import { dedupeFraming, separateDirection } from "./story-direction";
import type { PanelProductionDesign } from "./panel-production-design";

// Exercise repeated lines, a listener reaction and a silent insert in each scene.
function exchange(index: number) {
  const dialogue = [
    { speaker: "甲", line: "你确定已经把最后一份文件交给他了吗？" },
    { speaker: "乙", line: "我把文件留在这里的时候，门还开着。" },
    { speaker: "甲", line: "那我们再查一次。" },
  ];
  const beats = [
    { action: "甲展开文件夹；食指点住日期", camera: "中景", lineNumber: 1 },
    { action: "近景，低机位从桌边拍", camera: "近景" },
    { action: "乙收回伸向纸页的手", camera: "中近景，侧逆光", lineNumber: 2 },
    { action: "甲看向门锁", camera: "中景" },
    { action: "甲把文件夹推到桌边；钥匙滑落", camera: "俯拍", lineNumber: 3 },
  ];
  return {
    location: "办公室", timeOfDay: ["清晨", "正午", "深夜"][index],
    characters: ["甲", "乙"], action: "二人核对文件去向。", dialogue, beats, durationSeconds: 30,
  };
}
const scenes = [0, 1, 2].map(exchange);
const dialogue = scenes.flatMap(scene => scene.dialogue);
const limits = { minDurationSeconds: 1, maxDurationSeconds: 15 };
const assets = makePackage();
function plan(scenes: unknown[], targetSeconds = 90, range: ShotRange = limits) {
  const normalized = normalizeScriptEpisodeResponse({ episode: { title: "核对", scenes } }) as { episode: unknown };
  const firstEpisode = compileScriptEpisode(scriptEpisodeSchema.parse(normalized.episode), {
    locale: "zh", targetSeconds, assets, style: "realistic", ratio: "9:16",
  });
  const rows = buildShotDrafts({ ...assets, firstEpisode }, "draft", range).flat();
  return { firstEpisode, rows, total: rows.reduce((sum, row) => sum + row.panel.durationSeconds, 0) };
}

describe("dramatic turns and visible action in the initial board", () => {
  it("keeps distinct scenes at the same location and every reply without giving a camera or lighting note its own clock", () => {
    const { firstEpisode, rows, total } = plan(scenes);
    expect(firstEpisode.scenes).toHaveLength(scenes.length);
    expect(total).toBe(90);
    expect(rows.flatMap(row => row.dialogueLines.map(line => [line.speaker, line.content])))
      .toEqual(dialogue.map(line => [line.speaker, line.line]));
    const reply = rows.find(row => row.dialogueLines.some(line => line.speaker === "乙"))!.panel;
    expect(reply.description).toContain("乙收回伸向纸页的手");
    expect(reply.videoPrompt).toContain("侧逆光");
    const response = (JSON.parse(reply.motionBeatsJson) as PanelProductionDesign["motionBeats"])
      .find(beat => beat.action.includes("乙收回"))!;
    expect(response.endSecond - response.startSecond).toBeLessThanOrEqual(9);
    for (const { panel, dialogueLines } of rows) {
      const actions: PanelProductionDesign["motionBeats"] = JSON.parse(panel.motionBeatsJson);
      expect(panel.videoPrompt).not.toMatch(/(近景|中景|特写)，\1|保持当前构图|延续动作/u);
      expect([panel.description, panel.startStateJson, panel.endStateJson, panel.imagePrompt].join(" ")).not.toMatch(/低机位从桌边拍|侧逆光|中景，平视/u);
      expect(dialogueLines.reduce((sum, line) => sum + speechSeconds(line.content), 0)).toBeLessThanOrEqual(panel.durationSeconds);
      let cursor = 0;
      for (const beat of actions) {
        expect(beat.action).not.toMatch(/^(近景|中近景|中景|特写|低机位|侧逆光|平视)/u);
        expect(beat.startSecond).toBe(cursor);
        expect(beat.endSecond).toBeGreaterThan(cursor);
        cursor = beat.endSecond;
      }
      expect(cursor).toBe(panel.durationSeconds);
    }
  });

  it("keeps a long line audible and reserves time for a short reaction in the same segment", () => {
    const line = "你确定已经把最后一份文件交给他了吗？请再想一想。";
    const result = timeMotionBeats([
      { action: "甲提问", camera: "全景", startSecond: 0, endSecond: 1, turn: { content: line } },
      { action: "乙摇头", camera: "近景", startSecond: 1, endSecond: 2 },
    ], 7);
    expect(result[0].startSecond).toBe(0);
    expect(result[0].endSecond).toBeGreaterThanOrEqual(speechSeconds(line));
    expect(result[1].startSecond).toBe(result[0].endSecond);
    expect(result[1].endSecond).toBe(7);
    expect(result[1].startSecond).toBeLessThan(7);
  });

  it("recognizes labelled and timed directions without erasing changes in the frame", () => {
    expect(separateDirection("0–4秒　镜头：低角度中景，缓慢向上推镜。").action).toBe("");
    expect(separateDirection("Close-up. Low angle. The light flickers.").action).toBe("The light flickers.");
    expect(separateDirection("固定机位，低机位拍到雨落下。").action).toBe("低机位拍到雨落下。");
    expect(separateDirection("画面停留在窗前凋谢的花。").action).toContain("花");
    expect(dedupeFraming("0–4秒　近景，近景，门关上。")).toBe("0–4秒　近景，门关上。");
    expect(dedupeFraming("Medium shot, medium shot, the door swings open.")).toBe("Medium shot, the door swings open.");
    expect(dedupeFraming("不，不，我不同意。")).toBe("不，不，我不同意。");
  });

  it("normalizes duplicated, out-of-order duration options before choosing a split", () => {
    const range = { ...limits, durationOptions: [10, 6, 10, 6, 20, 0] };
    expect(shotRange(range)).toEqual({ minDurationSeconds: 6, maxDurationSeconds: 10, durationOptions: [6, 10] });
    const { rows, total } = plan(scenes, 90, range);
    expect(total).toBe(90);
    expect(rows.every(row => [6, 10].includes(row.panel.durationSeconds))).toBe(true);
  });

  it("uses only the cuts needed to fit a tight ceiling without fragmenting every gesture", () => {
    const beats = Array.from({ length: 40 }, (_, i) => ({ action: `她依次盖上第${i + 1}枚印章`, camera: "近景" }));
    const { rows, total } = plan([{ location: "档案室", action: "她给表单盖章", beats }], 90,
      { minDurationSeconds: 1, maxDurationSeconds: 4 });
    expect(total).toBe(90);
    expect(rows).toHaveLength(Math.ceil(90 / 4));
    expect(rows.flatMap(row => JSON.parse(row.panel.motionBeatsJson))).toMatchObject(beats);
  });

  it("moves time from an overestimated insert to a scene with enough action to carry it", () => {
    const { firstEpisode, total } = plan([
      { location: "窗前", action: "水珠落下。", durationSeconds: 50 },
      { location: "楼道", action: "他挨家敲门。", durationSeconds: 5,
        beats: Array.from({ length: 10 }, (_, i) => ({ action: "他敲响 " + (i + 1) + " 号门。" })) },
    ], 60);
    expect(firstEpisode.scenes[0].durationSeconds).toBeLessThanOrEqual(6);
    expect(total).toBe(60);
  });

  it.each([[6, 90], [8, 88], [10, 90], [15, 90]])("fits complete gestures and their effects into fixed %ss segments", (seconds, target) => {
    const actions = Array.from({ length: 22 }, (_, i) => ({
      action: `她翻到第${i + 1}页。纸上显出第${i + 1}枚印章。`,
      camera: "近景", cutBefore: [6, 12, 18].includes(i),
    }));
    const { rows, total } = plan([{ location: "书房", action: "她逐页核对印章", beats: actions }], 90, {
      minDurationSeconds: seconds, maxDurationSeconds: seconds, durationOptions: [seconds],
    });
    const material = rows.flatMap(row => JSON.parse(row.panel.motionBeatsJson) as PanelProductionDesign["motionBeats"]);
    expect(total).toBe(target);
    expect(material).toHaveLength(actions.length);
    expect(material.map(beat => beat.action)).toEqual(actions.map(beat => beat.action.slice(0, -1)));
    expect(rows.every(row => row.panel.durationSeconds === seconds)).toBe(true);
    expect(rows.filter(row => /她翻到第(7|13|19)页/u.test(row.panel.description))
      .every(row => /^她翻到第(7|13|19)页/u.test(row.panel.description))).toBe(true);
  });

  it("cuts on a reveal within one location, keeps the listener with the right line and preserves repeated speech", () => {
    const scene = {
      location: "门厅", action: "二人在门口对峙。",
      dialogue: [{ speaker: "甲", line: "是你？" }, { speaker: "乙", line: "是你？" }],
      beats: [
        { action: "甲望向乙", camera: "中景" },
        { action: "乙偏过脸，避开甲的视线", camera: "近景", lineNumber: 1 },
        { action: "乙突然亮出钥匙上的刻痕", camera: "特写", cutBefore: true, lineNumber: 2 },
        { action: "甲后退一步", camera: "全景" },
      ],
    };
    const { rows, total } = plan([scene, scene], 24);
    expect(total).toBe(24);
    expect(rows.map(row => row.panel.sceneNumber)).toEqual([0, 0, 1, 1]);
    expect(rows.map(row => row.dialogueLines.map(line => line.speaker))).toEqual([["甲"], ["乙"], ["甲"], ["乙"]]);
    expect(rows[0].panel.description).toContain("乙偏过脸");
    expect(rows[0].panel.description).not.toContain("刻痕");
    expect(rows[1].panel.description).toContain("刻痕");
  });

  it("uses a real silent insert and never stretches a single movement with filler to hit 90s", () => {
    const { rows, total, firstEpisode } = plan([{ location: "花园", action: "落叶飘进池塘。",
      beats: [{ action: "特写，侧逆光" }, { action: "落叶飘进池塘。" }] }]);
    expect(firstEpisode.targetDurationSeconds).toBe(90);
    expect(total).toBeLessThanOrEqual(9);
    expect(rows).toHaveLength(1);
    expect(rows[0].panel.description).toContain("落叶飘进池塘");
    expect(rows[0].panel.videoPrompt).toContain("侧逆光");
    expect(rows[0].dialogueLines).toEqual([]);
  });

  it.each([4, 6, 10, 12, 15])("keeps all speech and movement under a %ss ceiling", maxDurationSeconds => {
    const { rows } = plan(scenes, 90, { minDurationSeconds: 1, maxDurationSeconds });
    expect(rows.flatMap(row => row.dialogueLines.map(line => line.content)).join("")).toBe(dialogue.map(d => d.line).join(""));
    expect(rows.every(row => row.panel.durationSeconds <= maxDurationSeconds)).toBe(true);
    const action = rows.map(row => row.panel.description).join(" ");
    for (const beat of ["甲展开文件夹", "食指点住日期", "乙收回伸向纸页的手", "甲看向门锁", "甲把文件夹推到桌边"])
      expect(action.split(beat)).toHaveLength(scenes.length + 1);
    expect(action).toContain("钥匙滑落");
  });

  it.each([[6, 10], [5, 10], [6], [10], [15], [8]].map(options => ({ options })))(
    "fits fixed durations $options to the episode before committing to cuts", ({ options }) => {
      const { rows, total } = plan(scenes, 90, {
        minDurationSeconds: options[0], maxDurationSeconds: options.at(-1)!, durationOptions: options,
      });
      expect(total).toBe(options[0] === 8 ? 88 : 90);
      expect(rows.every(row => options.includes(row.panel.durationSeconds))).toBe(true);
      expect(rows.flatMap(row => row.dialogueLines.map(line => line.content)).join("")).toBe(dialogue.map(d => d.line).join(""));
      expect(rows.at(-1)?.panel.description).toContain("钥匙滑落");
    },
  );
});
