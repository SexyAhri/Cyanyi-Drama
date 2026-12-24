import { describe, expect, it } from "vitest";

import { parseApprovedScreenplay } from "./approved-screenplay-parser";
import { compileStandardProductionScript } from "./standard-production-script";
import { buildDirectorScenes } from "./storyboard-scene-contract";

const chinese = `成片规格：45 秒｜16:9 国风动画
核心剧情：林岚把钥匙交给阿虎。
全局视听规则：冷暖光对比。
本集资产：
角色：林岚、阿虎
场景：山门、偏院
道具：铜钥匙、红灯笼

场次 01｜预计时长：20 秒｜外景·山门·清晨
画面与动作：林岚提起红灯笼，把铜钥匙交给阿虎。
镜头表达：双人中景。
对白/旁白：
林岚：拿好：别让它离手。
旁白：钟声停了。
阿虎（内心独白）：只有一次机会。
阿虎（轻声）：知道了。
声音与氛围：风声。

场次 02｜预计时长：25 秒｜内景·偏院·入夜
画面与动作：阿虎收好铜钥匙。
石灯照着书桌。
镜头表达：手部特写。
对白/旁白：无
声音与氛围：衣料摩擦。`;

const english = `Finished runtime: 45 seconds, 16:9, painted animation
Core story: Mira hands the key to Jon.
Global audiovisual direction: Cold dawn and warm lamps.
Episode assets:
Characters: Mira Stone, Jon Vale
Locations: Mountain Gate, Side Room
Props: Brass Key, Red Lantern

Scene 01 | Estimated duration: 20 seconds | EXT - Mountain Gate - Dawn
Visual and action: Mira Stone raises the Red Lantern and hands the Brass Key to Jon Vale.
Camera: Medium two shot.
Dialogue/narration:
Mira Stone: Take it.
Narrator: The bell fell silent.
Jon Vale (inner monologue): We have one chance.
Jon Vale (quietly): Consider this: we leave now.
Sound: Wind.

Scene 02 | Estimated duration: 25 seconds | INT - Side Room - Night
Visual and action: Jon Vale pockets the Brass Key.
Camera: Close-up.
Dialogue/narration: None
Sound: Cloth rustles.`;

describe("compileStandardProductionScript", () => {
  it("compiles the Chinese adaptation template without changing source slices or speech order", () => {
    const source = chinese.replaceAll("\n", "\r\n") + "\r\n";
    const compiled = compileStandardProductionScript(source, { characters: ["白鹤"], locations: ["渡口"], props: ["石灯", "雨伞"] });
    expect(compiled?.units.map(unit => unit.text).join("")).toBe(source);
    expect(compiled?.units[0].text).toContain("全局视听规则");
    expect(compiled?.units.map(unit => parseApprovedScreenplay(unit.text)[0].durationSeconds)).toEqual([20, 25]);
    expect(compiled?.data.assets).toEqual({ characters: ["林岚", "阿虎"], locations: ["山门", "偏院"], props: ["铜钥匙", "红灯笼", "石灯"] });
    expect(compiled?.data.scenes).toMatchObject([
      { endUnitId: "U0001", props: ["铜钥匙", "红灯笼"], scene: {
        heading: { intExt: "EXT", location: "山门", time: "清晨" }, characters: ["林岚", "阿虎"],
        description: "镜头表达：双人中景。\n声音与氛围：风声。",
        content: [
          { type: "action", text: "林岚提起红灯笼，把铜钥匙交给阿虎。" },
          { type: "dialogue", character: "林岚", parenthetical: null, lines: "拿好：别让它离手。" },
          { type: "voiceover", character: null, text: "钟声停了。" },
          { type: "voiceover", character: "阿虎", text: "只有一次机会。" },
          { type: "dialogue", character: "阿虎", parenthetical: "轻声", lines: "知道了。" },
        ],
      } },
      { endUnitId: "U0002", props: ["铜钥匙", "石灯"], scene: {
        heading: { intExt: "INT", location: "偏院", time: "入夜" }, characters: ["阿虎"],
        content: [{ type: "action", text: "阿虎收好铜钥匙。\n石灯照着书桌。" }],
      } },
    ]);
  });

  it("compiles the English template with multiword names and preserves dialogue containing colons", () => {
    const compiled = compileStandardProductionScript(english);
    expect(compiled?.units.map(unit => unit.text).join("")).toBe(english);
    expect(compiled?.units.map(unit => parseApprovedScreenplay(unit.text)[0].durationSeconds)).toEqual([20, 25]);
    expect(compiled?.data.assets).toEqual({ characters: ["Mira Stone", "Jon Vale"], locations: ["Mountain Gate", "Side Room"], props: ["Brass Key", "Red Lantern"] });
    expect(compiled?.data.scenes[0].scene).toEqual({
      heading: { intExt: "EXT", location: "Mountain Gate", time: "Dawn" },
      description: "镜头表达：Medium two shot.\n声音与氛围：Wind.", characters: ["Mira Stone", "Jon Vale"],
      content: [
        { type: "action", text: "Mira Stone raises the Red Lantern and hands the Brass Key to Jon Vale." },
        { type: "dialogue", character: "Mira Stone", parenthetical: null, lines: "Take it." },
        { type: "voiceover", character: null, text: "The bell fell silent." },
        { type: "voiceover", character: "Jon Vale", text: "We have one chance." },
        { type: "dialogue", character: "Jon Vale", parenthetical: "quietly", lines: "Consider this: we leave now." },
      ],
    });
    expect(compiled?.data.scenes[1].scene.heading).toEqual({ intExt: "INT", location: "Side Room", time: "Night" });
    expect(compiled?.data.scenes[1].scene.content).toHaveLength(1);
  });

  it("preserves scene-local cast and props from the adopted package's labelled format", () => {
    const source = `场次 1｜时长：8秒｜INT·偏院·夜
人物：林岚、阿虎
道具：铜钥匙
画面与动作：林岚背对阿虎，握住铜钥匙。
对白/旁白：
林岚：等一等。
镜头：近景
声音：落雨声`;
    const compiled = compileStandardProductionScript(source);
    expect(compiled?.data.scenes[0]).toMatchObject({ props: ["铜钥匙"], scene: {
      characters: ["林岚", "阿虎"], heading: { intExt: "INT", location: "偏院", time: "夜" },
      description: "镜头表达：近景\n声音与氛围：落雨声",
    } });
  });

  it("recognizes Markdown scene and field labels while retaining original markup and speech emphasis", () => {
    const source = `**成片规格：15 秒｜水墨动画｜16:9**
**场次 01｜预计时长：15 秒｜外景·练武场·深冬夜**
**画面与动作：** 韩宇握紧铁石，屈膝发力。
**镜头表达**：低角度中景。
**对白/旁白：** 韩宇：我一定要举起**铁石**：现在。
**声音与氛围：** 寒风与铁石摩擦声。`;
    const compiled = compileStandardProductionScript(source);
    expect(compiled?.units).toEqual([{ id: "U0001", text: source }]);
    expect(parseApprovedScreenplay(compiled!.units[0].text)[0].durationSeconds).toBe(15);
    expect(compiled?.data.scenes[0].scene).toEqual({
      heading: { intExt: "EXT", location: "练武场", time: "深冬夜" },
      characters: ["韩宇"],
      description: "镜头表达：低角度中景。\n声音与氛围：寒风与铁石摩擦声。",
      content: [
        { type: "action", text: "韩宇握紧铁石，屈膝发力。" },
        { type: "dialogue", character: "韩宇", parenthetical: null, lines: "我一定要举起**铁石**：现在。" },
      ],
    });
  });

  it("leaves timing open when a scene has a complete heading without a duration", () => {
    const source = `## **Scene 01 | INT - Pump Room - Night**
**Visual and action:** Mira Stone switches the light on.
**Dialogue/narration:**
**Mira Stone:** Wait, then move.
**Sound:** A relay clicks.`;
    const compiled = compileStandardProductionScript(source);
    expect(compiled?.units[0].text).toBe(source);
    const directorScenes = buildDirectorScenes([{
      id: "clip-1",
      props: [],
      screenplay: JSON.stringify({
        clipId: "clip-1",
        originalText: compiled!.units[0].text,
        scenes: [{ sceneNumber: 0, ...compiled!.data.scenes[0].scene }],
      }),
    }], []);
    expect(directorScenes[0]).toMatchObject({
      heading: { intExt: "INT", location: "Pump Room", time: "Night" },
      units: [{ type: "action" }, { type: "dialogue", speaker: "Mira Stone", text: "Wait, then move." }],
    });
    expect(directorScenes[0]).not.toHaveProperty("plannedSeconds");
  });

  it.each([
    ["unstructured prose", "林岚推开门，把钥匙放进抽屉。"],
    ["a missing location or time", chinese.replace("外景·山门·清晨", "外景·山门")],
    ["a missing INT/EXT", chinese.replace("外景·山门·清晨", "山门·清晨")],
    ["a scene number gap", chinese.replace("场次 02", "场次 03")],
    ["a missing action", chinese.replace("画面与动作：林岚提起红灯笼，把铜钥匙交给阿虎。\n", "")],
    ["an empty dialogue section", chinese.replace("对白/旁白：无", "对白/旁白：")],
    ["an unidentified spoken line", chinese.replace("林岚：拿好：别让它离手。", "拿好。")],
    ["two turns on one line", chinese.replace("林岚：拿好：别让它离手。\n", "林岚：拿好。阿虎：好。\n")],
    ["an unknown Markdown field", chinese.replace("镜头表达：双人中景。", "**调度建议：** 双人中景。")],
    ["an unknown label inside the declared dialogue section", english.replace("Narrator: The bell fell silent.", "**Editing notes:** Cut here.")],
    ["an invalid duration", english.replace("20 seconds", "unknown duration")],
  ])("falls back without producing a partial script for %s", (_, source) => {
    expect(compileStandardProductionScript(source)).toBeNull();
  });
});
