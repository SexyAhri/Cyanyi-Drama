import { existsSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { storySetupSchema } from "@/lib/studio/production-input";
import {
  DEFAULT_SETUP, SCRIPT_TRENDING_TOPICS, choiceLabel, scriptChoices, setupBrief, setupFromInspiration,
} from "./script-setup-data";
import { applySetupNumbers, ChoiceField, readSetupNumbers } from "./script-setup-fields";

describe("script setup editor", () => {
  it("has a distinct illustration and a localized, valid setup for each premise", () => {
    expect(SCRIPT_TRENDING_TOPICS.length).toBeGreaterThanOrEqual(16);
    expect(new Set(SCRIPT_TRENDING_TOPICS.map(item => item.image)).size).toBe(SCRIPT_TRENDING_TOPICS.length);
    expect(Object.keys(scriptChoices.genres).length).toBeGreaterThanOrEqual(33);
    for (const topic of SCRIPT_TRENDING_TOPICS) {
      expect(existsSync("public/art-styles/" + topic.image + ".webp")).toBe(true);
      for (const locale of ["en", "zh-CN"] as const) {
        const setup = setupFromInspiration(DEFAULT_SETUP, topic, locale);
        expect(setup.storyIdea).toBe(locale === "en" ? topic.ideaEn : topic.idea);
        expect(storySetupSchema.parse(setup)).toEqual(setup);
        for (const [field, values] of Object.entries(topic.settings)) {
          for (const value of values) {
            expect(choiceLabel(field as keyof typeof scriptChoices, value, "en")).not.toBe(value);
          }
        }
      }
    }
  });

  it("only replaces a library premise, leaving user writing, project look and narrative choices intact", () => {
    const [first, second] = SCRIPT_TRENDING_TOPICS;
    const base = storySetupSchema.parse({
      pacing: "三次转折", artStyle: "chinese-ink", episodeCount: 13, creativeNotes: "保留旧照片",
      productionConstraints: { targetDurationSeconds: 55, propPolicy: "minimal" },
    });
    const initial = setupFromInspiration(base, first, "en");
    const changed = setupFromInspiration(initial, second, "zh-CN");
    expect(changed).toEqual({ ...base, ...second.settings, storyIdea: second.idea });
    const handwritten = { ...initial, storyIdea: first.ideaEn + " At midnight." };
    expect(setupFromInspiration(handwritten, second, "en")).toEqual({ ...handwritten, ...second.settings });
    expect(choiceLabel("pacing", base.pacing!, "en")).toBe("三次转折");
  });

  it("offers individual editing for legacy descriptions and promotion only for secondary genres", () => {
    const character = "报社的实习摄影师总在按下快门的前一秒认出失踪的家人。";
    const setup = storySetupSchema.parse({ characters: [character], genres: ["悬疑推理", "家庭伦理"] });
    const field = (key: "characters" | "genres") => renderToStaticMarkup(createElement(ChoiceField, {
      locale: "zh-CN", field: key, setup, onChange: () => {},
    }));
    expect(field("characters")).toContain(character);
    expect(field("characters")).toContain("编辑角色设定 1");
    expect(field("characters")).toContain("移除角色设定 1");
    expect(field("genres")).toContain("设为主题材 · 家庭伦理");
    expect(field("genres")).not.toContain("设为主题材 · 悬疑推理");
  });

  it("keeps optional fields unspecified, accepts the upper bounds and allows clearing explicit counts", () => {
    const original = storySetupSchema.parse({});
    expect(original).toEqual(DEFAULT_SETUP);
    const numbers = readSetupNumbers(original);
    expect(applySetupNumbers(original, numbers)).toEqual(DEFAULT_SETUP);
    const changed = applySetupNumbers(original, { ...numbers, episodeCount: "100", characterCount: "10", sceneCount: "3", targetDurationSeconds: "3600" })!;
    expect(storySetupSchema.parse(changed)).toEqual(changed);
    const final = applySetupNumbers(changed, { ...readSetupNumbers(changed), characterCount: "", sceneCount: "" });
    expect(final?.productionConstraints).toEqual({ targetDurationSeconds: 3600 });
    for (const episodeCount of ["101", "1.5", "", "-3", "0", "2e1"]) {
      expect(applySetupNumbers(original, { ...numbers, episodeCount })).toBeNull();
    }
    expect(applySetupNumbers(original, { ...numbers, targetDurationSeconds: "3601" })).toBeNull();
  });

  it("carries all creative fields and exact limits to the bilingual review", () => {
    const values = {
      genres: ["喜剧", "家庭伦理", "街头纪录"], tone: ["紧张压迫", "怀旧"], pacing: "慢热递进",
      pointOfView: "旁观者视角", ending: "温暖团圆", creativeNotes: "别动那张老照片",
      productionConstraints: { propPolicy: "inline", sceneCount: 4, locationCount: 2, characterCount: 3 },
    };
    const setup = storySetupSchema.parse(values);
    const brief = setupBrief(setup, "en");
    for (const value of ["Comedy, Family drama, 街头纪录", "Tense, Nostalgic", "Slow build", "Observer", "Reunion",
      "Keep in scenes", "Scenes in episode 1: 4", "Locations: 2", "Characters: 3", values.creativeNotes]) {
      expect(brief).toContain(value);
    }
    expect(setupBrief(setup, "zh-CN")).toContain("节奏：慢热递进");
    expect(storySetupSchema.safeParse({ genres: [...values.genres, "第四个"] }).success).toBe(false);
    expect(storySetupSchema.safeParse({ creativeNotes: "a".repeat(1201) }).success).toBe(false);
    expect(storySetupSchema.safeParse({ ending: " " }).success).toBe(false);
  });
});
