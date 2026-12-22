import { describe, expect, it } from "vitest";

import {
  applyProjectArtStyle,
  getProjectArtStylePrompt,
  getProjectArtStyleDirective,
  getProjectArtStyleLabel,
  isProjectArtStyleId,
  PROJECT_ART_STYLES,
} from "./art-style";

describe("project art style", () => {
  it("resolves explicit localized labels", () => {
    expect(getProjectArtStyleLabel("chinese-ink", "zh-CN")).toBe("中国水墨动画");
    expect(getProjectArtStyleLabel("american-comic", "en")).toBe("American comic");
  });

  it("builds a project-wide non-mixing constraint", () => {
    const directive = getProjectArtStyleDirective("chinese-comic", "zh");
    expect(directive).toContain("最高优先级");
    expect(directive).toContain("所有角色、场景、道具、分镜图和视频");
    expect(directive).toContain("禁止自行推断、切换或混入");
  });

  it("uses one visual description across editing, previews and submission", () => {
    for (const { id } of PROJECT_ART_STYLES) {
      const style = getProjectArtStylePrompt(id, "zh");
      const prompt = applyProjectArtStyle("角色站在山门前", id, "zh");
      expect(prompt).toBe(style + "\n角色站在山门前");
      expect(prompt).not.toMatch(/最高优先级|全程使用|自行推断/);
      expect(applyProjectArtStyle(prompt, id, "zh")).toBe(prompt);
    }
  });

  it("keeps hand-written style and custom directions intact", () => {
    const prompt = "美式漫画风格，深红油墨，纸张微微泛黄。";
    expect(applyProjectArtStyle(prompt, "american-comic", "zh")).toBe(prompt);
    expect(applyProjectArtStyle("黑猫", "custom:铅笔轻描，纸面留白", "zh"))
      .toBe("铅笔轻描，纸面留白\n黑猫");
    expect(applyProjectArtStyle("黑猫", null, "zh")).toBe("黑猫");
  });

  it("replaces legacy generated style instructions without repeating the style", () => {
    const legacy = getProjectArtStyleDirective("american-comic", "zh");
    const prompt = applyProjectArtStyle(legacy + "\n" + legacy + "\n黑猫", "american-comic", "zh");
    expect(prompt).toBe("美式漫画风格，明确墨线与图形化明暗。\n黑猫");
  });

  it("recognizes only supported selectable styles", () => {
    expect(isProjectArtStyleId("stylized-3d")).toBe(true);
    expect(isProjectArtStyleId("ink animation")).toBe(false);
  });
});
