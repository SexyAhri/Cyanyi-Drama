import { describe, expect, it } from "vitest";
import {
  bindRegistry, preserveShotBindings, projectRegistry, readBindings, readContext, shotUses, withVisualCues,
} from "./visual-bindings";

const character = { id: "actor", name: "韩宇", kind: "character", cue: "韩宇穿深青短衫" } as const;
const prop = { id: "box", name: "铁盒", kind: "prop", cue: "铁盒有银色暗纹" } as const;
const location = { id: "yard", name: "院落", kind: "location" } as const;
const registry = projectRegistry({ characters: [character], props: [prop], locations: [location] });
const shot = { characters: ["韩宇"], props: ["铁盒"], locationName: "院落" };
const previous = {
  worldContextJson: JSON.stringify({ assetBindings: { links: [character, prop], pending: ["院落"] } }),
  propsJson: JSON.stringify(shot.props),
};

describe("shot asset bindings", () => {
  it("reads legacy context safely and ignores malformed bindings", () => {
    for (const value of [undefined, null, "[1]", "null", "{bad", '"text"'])
      expect(readBindings(readContext(value))).toEqual({ links: [] });
    expect(readBindings({ assetBindings: {
      links: [null, { ...prop, id: 3 }, { ...prop, kind: "voice" }, { ...prop, cue: {} }, prop],
      manual: "true", pending: [1, "院落"], explicitProps: ["铁盒", false],
    } })).toEqual({ links: [prop], pending: ["院落"], explicitProps: ["铁盒"] });
  });

  it("binds exact names by kind and reuses a reviewed cue only for the same asset", () => {
    expect(projectRegistry()).toEqual([]);
    expect(registry).toEqual([
      { id: "actor", name: "韩宇", kind: "character" }, location, { id: "box", name: "铁盒", kind: "prop" },
    ]);
    expect(shotUses(shot, { kind: "prop", name: "韩宇" })).toBe(false);
    expect(shotUses(shot, { kind: "location", name: "院" })).toBe(false);
    expect(bindRegistry(shot, registry, [character, { ...prop, id: "different" }]))
      .toEqual([character, location, registry[2]]);
    expect(bindRegistry(shot, registry, [{ ...prop, name: "旧盒" }])).toEqual(registry);
  });

  it("retains reviewed links and pending changes, and honors removal of all props", () => {
    const worldContext = {
      weather: "雨", explicitShotProps: ["铁盒"],
      assetBindings: { links: [{ ...character, cue: "未经审核" }], pending: [] },
    };
    const context = preserveShotBindings({ ...shot, props: [], worldContext }, previous, true, registry);
    expect(context).toEqual({
      weather: "雨",
      assetBindings: { links: [character, location], manual: true, explicitProps: [], pending: ["院落"] },
    });
    expect(worldContext.explicitShotProps).toEqual(["铁盒"]);
    expect(preserveShotBindings({ worldContext: { assetBindings: worldContext.assetBindings } }, undefined, false))
      .toBeUndefined();
    expect(readBindings(preserveShotBindings({ ...shot, props: [] }, previous, false) ?? {}).links).toEqual([character]);
  });

  it("separates generated prop evidence from manual edits and preserves a previous manual flag", () => {
    const generated = { ...shot, worldContext: { explicitShotProps: ["铁盒", "无关道具", 42] } };
    const context = preserveShotBindings(generated, previous, true, registry, false);
    expect(context).toEqual({ assetBindings: { links: [character, location, prop], pending: ["院落"], explicitProps: ["铁盒"] } });
    const edited = { worldContextJson: JSON.stringify({ assetBindings: { links: [character], manual: true } }) };
    const refreshed = preserveShotBindings(generated, edited, false, registry, false);
    expect(readBindings(refreshed ?? {}).manual).toBe(true);
  });

  it("appends only missing approved cues to each segment without rewriting the source", () => {
    const segments = [{ index: 0, prompt: character.cue }, { index: 1, prompt: "指尖轻触盒盖。" }];
    const updated = withVisualCues(segments, previous.worldContextJson);
    expect(updated[0].prompt.split(character.cue)).toHaveLength(2);
    expect(updated[0].prompt).toContain(prop.cue);
    expect(updated[1]).toMatchObject({ index: 1, prompt: expect.stringContaining(character.cue) });
    expect(updated[1].prompt).toContain(prop.cue);
    expect(segments[1].prompt).toBe("指尖轻触盒盖。");
    expect(withVisualCues(updated, previous.worldContextJson)).toEqual(updated);
    expect(withVisualCues(segments, null)).toBe(segments);
  });
});
