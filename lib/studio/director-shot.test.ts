import { describe, it, expect } from "vitest";
import { appendVideoDirection, performanceOf, shotAction, shotUpdate } from "./director-shot-contract";

const original = {
  characters: ["甲","乙"], cameraMove: "固定", description: "动作", videoPrompt: "视频",
  sfxCues: [{ description: "船桨声", startSecond: 0, endSecond: 1 }], durationSeconds: 5,
  actingNotes: { sourceSpeech: true, characters: [
    { name: "甲", emotion: "开心", action: "起身" }, { name: "乙", action: "站定" },
  ] },
};
const target = { action: "apply", episodeId: "episode", panelId: "panel", version: 4, updatedAt: "2026-01-01T00:00:00.000Z" };

describe("directing one shot", () => {
  it("updates only selected fields, preserves other cast and timed cues", () => {
    expect(shotUpdate(original, "甲", { cameraMove: "拉远" })).toEqual({cameraMove:"拉远"});
    expect(performanceOf(original, "乙")).toBe("站定");
    const patch = shotUpdate(original, "甲", { performance:"转身", sound:"落雨" });
    expect(JSON.parse(patch.actingNotesJson!)).toEqual({
      sourceSpeech: true, characters: [{ name:"甲", emotion:"开心", action:"转身" }, original.actingNotes.characters[1]],
    });
    expect(JSON.parse(patch.sfxCuesJson!)).toEqual([original.sfxCues[0], expect.objectContaining({ description: "落雨" })]);
    expect(original.actingNotes.characters[0].action).toBe("起身");
    expect(shotUpdate({...original,characters:[]}, undefined, {performance:"帘子摆动"})).toEqual({description:"帘子摆动"});
  });

  it("rejects unavailable performers, empty updates, edits to protected fields and missing baseline", () => {
    expect(() => shotUpdate(original,"丙",{performance:"走来"})).toThrow();
    expect(() => shotUpdate(original,undefined,{performance:"走来"})).toThrow();
    for (const changes of [{}, {lipSyncText:"换句台词"}, {videoDirection:"【声音与台词】"}, {cameraMove:"  "}])
      expect(shotAction.safeParse({...target, changes}).success).toBe(false);
    expect(shotAction.safeParse({...target,version:undefined,changes:{sound:"雨声"}}).success).toBe(false);
  });

  it("preserves approved speech at the end of the prompt", () => {
    const audio = "【声音与台词】\n贺平：别回头。\n【声音与台词结束】";
    expect(appendVideoDirection("渡口\n"+audio, "跟拍")).toBe("渡口\n跟拍\n"+audio);
    expect(appendVideoDirection(null,"跟拍")).toBe("跟拍");
  });
});
