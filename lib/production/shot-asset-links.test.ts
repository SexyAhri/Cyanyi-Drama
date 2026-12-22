import { describe, expect, it } from "vitest";
import { resolveShotProps } from "./shot-asset-links";

describe("registered prop references", () => {
  const names = ["刀", "面", "面巾", "葱花与葱白", "空碗"];
  const sceneProps = ["空碗", "葱花与葱白", "面"];
  it("matches visible parts of named sets and props missing from the scene list", () => {
    expect(resolveShotProps({ names, sceneProps, text: "他把刀收回，用筷子夹出一截葱白。" }))
      .toEqual(["葱花与葱白", "刀"]);
    expect(resolveShotProps({ names, sceneProps, text: "葱花落进空碗，抬眼看向蒙面人。" }))
      .toEqual(["空碗", "葱花与葱白"]);
  });

  it("separates single-character props from places, ordinary words and longer prop names", () => {
    const match = (text: string) => resolveShotProps({ names, sceneProps, text });
    expect(match("面部特写，蒙面人站在面摊前，抬头看向对面。")).toEqual([]);
    expect(match("他摘下面巾，擦了擦表面。")).toEqual(["面巾"]);
    expect(match("他把面巾放下，挑起一筷面。")).toEqual(["面", "面巾"]);
    expect(match("蒙面人拔刀。")).toEqual(["刀"]);
    expect(match("桌上的葱断了。")).toEqual([]);
  });

  it("resolves only unique aliases, prioritizing exact names and then scene evidence", () => {
    const sets = ["信封与信纸", "信纸和钢笔"];
    const text = "他收起信纸。";
    expect(resolveShotProps({ names: sets, sceneProps: [], text })).toEqual([]);
    expect(resolveShotProps({ names: sets, sceneProps: [sets[1]], text })).toEqual([sets[1]]);
    expect(resolveShotProps({ names: [...sets, "信纸"], sceneProps: [sets[1]], text })).toEqual(["信纸"]);
    expect(resolveShotProps({ names: ["信纸", "信纸"], sceneProps: ["信纸"], text })).toEqual([]);
    expect(resolveShotProps({ names: ["钥匙", "钥匙扣"], sceneProps: [], text: "拿起钥匙扣。" })).toEqual(["钥匙扣"]);
    expect(resolveShotProps({ names: ["千年和平勋章", "机关盒（又名暗匣）"], sceneProps: [], text: "他打开千年未动的暗匣。" }))
      .toEqual(["机关盒（又名暗匣）"]);
  });

  it("keeps explicit registered choices, respects word boundaries and supports case variants", () => {
    expect(resolveShotProps({ names: ["Key", "Box", "Ink and Pen"], sceneProps: [],
      text: "A monkey grabs the PEN.", explicit: ["Box", "Box", "Alice"] })).toEqual(["Box", "Ink and Pen"]);
  });
});
