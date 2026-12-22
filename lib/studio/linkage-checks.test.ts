import { describe, expect, it } from "vitest";
import { checkShot, type CheckPanel } from "./linkage-checks";

const actor = { kind: "character", name: "阿青", cue: "阿青：短发，蓝色长袍，避免白色长袍" } as const;
const shot: CheckPanel = {
  description: null, imagePrompt: null, videoPrompt: null, firstLastFramePrompt: null,
  startStateJson: null, endStateJson: null, worldContextJson: null, motionBeatsJson: null,
  locationName: "院落", speakingCharacter: null, lipSyncText: null, subtitleText: null,
  voiceoverText: null, lipSyncAssetId: null, videoAssetId: null, clipId: "clip", episodeId: "ep",
  time: "深夜", voiceLines: [], profiles: [actor, { kind: "prop", name: "木盒" }],
};
const state = (body: string) => JSON.stringify({ body });
const line = (speaker: string, content: string, delivery = "dialogue") =>
  ({ speaker, content, delivery, audioAssetId: null });
const ledger = (...dialogueLedger: ReturnType<typeof line>[]) => JSON.stringify({ dialogueLedger });

describe("shot continuity evidence", () => {
  it("flags concrete costume, lighting and opening pose differences for human review", () => {
    const results = checkShot({
      ...shot, imagePrompt: "正午阳光，阿青身穿红色长袍，坐在桌边。", startStateJson: state("阿青站在门外"),
    });
    expect(results.map(result => result.area).sort()).toEqual(["appearance", "frame", "lighting"]);
    expect(results.every(result => result.review)).toBe(true);
    expect(results.find(result => result.area === "appearance")?.message).toMatch(/阿青.*蓝色长袍.*红色长袍/u);
  });

  it("ignores future positions, dialogue, negative constraints and someone else's outfit", () => {
    expect(checkShot({
      ...shot, profiles: [...shot.profiles, { kind: "character", name: "小雨" }],
      imagePrompt: "小雨身穿红色长袍。阿青站在窗前，避免阳光。室内亮着日光灯。",
      firstLastFramePrompt: "首帧：阿青站立。尾帧：阿青坐在椅子上。",
      videoPrompt: "阿青看向窗外。\n【声音与台词】\n阿青：明天是白天出发吗？\n【声音与台词结束】",
      startStateJson: state("阿青站立"),
    })).toEqual([]);
  });

  it("uses the first timed action, excluding later beats and anticipated actions", () => {
    const panel = { ...shot, motionBeatsJson: JSON.stringify([{ action: "阿青站起身。" }, { action: "阿青坐下。" }]) };
    expect(checkShot({ ...panel, imagePrompt: "阿青站在门前。" })).toMatchObject([{ area: "frame", review: true }]);
    expect(checkShot({ ...panel, imagePrompt: "阿青坐在椅子上，准备站起身。" })).toEqual([]);
  });

  it("compares completed prop actions only with the matching first beat", () => {
    const next = { ...shot, description: "阿青打开木盒。", imagePrompt: "阿青已经打开木盒。" };
    expect(checkShot(next)).toMatchObject([{ area: "frame", review: true }]);
    expect(checkShot({ ...next, imagePrompt: "阿青已经打开木门。" })).toEqual([]);
    expect(checkShot({ ...next, description: "阿青再次打开木盒。" })).toEqual([]);
    expect(checkShot({ ...next, videoPrompt: "阿青穿白袍打开木盒。", imagePrompt: "阿青站在门外。" }))
      .toMatchObject([{ area: "appearance", review: true }]);
  });

  it("compares consecutive poses in the same set across an episode cut but skips jumps", () => {
    const previous = { ...shot, episodeId: "ep-old", clipId: "clip-old", endStateJson: state("阿青跪在院中") };
    const next = { ...shot, startStateJson: state("阿青站在院中") };
    expect(checkShot(next, previous)).toMatchObject([{ area: "transition", review: true, message: expect.stringContaining("上一集末镜") }]);
    expect(checkShot({ ...next, time: "清晨" }, previous)).toEqual([]);
    expect(checkShot({ ...next, description: "闪回小时候" }, previous)).toEqual([]);
    expect(checkShot({ ...next, locationName: "街口" }, previous)).toEqual([]);
  });

  it("checks which hand holds the same registered object", () => {
    const previous = { ...shot, endStateJson: state("阿青左手握着木盒") };
    expect(checkShot({ ...shot, startStateJson: state("阿青右手拿着木盒") }, previous))
      .toMatchObject([{ area: "transition", review: true, message: expect.stringContaining("木盒") }]);
    expect(checkShot({ ...shot, startStateJson: state("阿青右手拿起铜钱") }, previous)).toEqual([]);
    expect(checkShot({ ...shot, startStateJson: JSON.stringify({ hands: "右手拿着木盒" }) }, previous))
      .toMatchObject([{ area: "transition", review: true }]);
  });

  it("leaves malformed historical fields, silence and ambiguous descriptions alone", () => {
    expect(checkShot({
      ...shot, worldContextJson: "{", startStateJson: "站立", endStateJson: "null", motionBeatsJson: "{{",
      subtitleText: "数日之后", imagePrompt: "一个人身穿红袍。", videoPrompt: "从白昼过渡到夜晚。",
    })).toEqual([]);
  });
});

describe("speech and lip-sync evidence", () => {
  const first = line("阿青", "等等。"), second = line("小雨", "走吗？");
  const narration = line("旁白", "夜幕降临。", "voiceover");

  it("distinguishes missing or changed linked lines and a wrong lip-sync speaker", () => {
    const next = { ...shot, worldContextJson: ledger(first), speakingCharacter: "小雨", lipSyncText: "等等。" };
    const issues = checkShot(next);
    expect(issues).toMatchObject([{ area: "voice", review: false }, { area: "lipsync", review: false }]);
    expect(checkShot({ ...next, voiceLines: [second] })[0].message).toMatch(/等等.*走吗/u);
  });

  it("preserves order and repeated dialogue, allowing adjacent splits and punctuation differences", () => {
    const next = { ...shot, worldContextJson: ledger(first, first, second, narration),
      voiceLines: [line("阿青", "等 等！等等"), second, narration], voiceoverText: "夜幕降临" };
    expect(checkShot(next)).toEqual([]);
    expect(checkShot({ ...next, voiceLines: [first, second, narration] })).toMatchObject([{ area: "voice", review: false }]);
    expect(checkShot({ ...next, voiceLines: [second, first, first, narration] })).toMatchObject([{ area: "voice", review: false }]);
  });

  it("compares explicit lip-sync text and recognizes missing source video", () => {
    const next = { ...shot, voiceLines: [first], speakingCharacter: "阿青", lipSyncText: "回家。" };
    expect(checkShot(next)).toMatchObject([{ area: "lipsync", review: false, message: expect.stringContaining("等等") }]);
    expect(checkShot({ ...shot, lipSyncAssetId: "sync" })).toMatchObject([{ area: "lipsync", review: false }]);
  });

  it("does not assume a separate recording or lip-sync deliverable for native speech and narration", () => {
    const next = { ...shot, voiceLines: [first, narration], subtitleText: "阿青：等等。\n旁白：夜幕降临。",
      lipSyncText: first.content, voiceoverText: narration.content, videoAssetId: "video" };
    expect(checkShot(next)).toEqual([]);
    expect(checkShot({ ...next, voiceLines: [{ ...first, audioAssetId: "voice" }, narration] }))
      .toMatchObject([{ area: "voice", review: true }]);
    expect(checkShot({ ...shot, voiceLines: [narration], videoAssetId: "video", lipSyncAssetId: "sync" }))
      .toMatchObject([{ area: "lipsync", review: true }]);
  });
});
