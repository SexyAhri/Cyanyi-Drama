import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { PROJECT_ART_STYLES } from "@/lib/projects/art-style";
import { createProjectHref } from "@/lib/projects/creation-intent";
import { filmFilters, getCollection, stories, storyRow, styleFilters } from "./stories";

describe("theater and style gallery", () => {
  it("pairs each preset with a public still and a distinct opening scene", () => {
    expect(stories.map(s => s.style).sort()).toEqual(PROJECT_ART_STYLES.map(s => s.id).sort());
    expect(new Set(stories.map(s => s.title)).size).toBe(stories.length);
    for (const story of stories) {
      const bytes = readFileSync(join(process.cwd(), "public/theater", story.style + ".webp"));
      expect(bytes.toString("ascii", 8, 12)).toBe("WEBP");
      expect(story.script.length).toBeGreaterThan(1);
      expect(createProjectHref(story.style)).toBe("/projects?create=1&artStyle=" + story.style);
    }
  });

  it("starts with different selections for story discovery and art selection", () => {
    const films = getCollection("精选");
    expect(films[0].title).toBe("雾港来电");
    expect(storyRow(films, 1)).not.toContain(films[0]);
    expect(getCollection("全部")[0].style).toBe("cyberpunk-sci-fi");
  });

  it.each([...new Set([...filmFilters, ...styleFilters])])("can reach each %s entry in groups of six", filter => {
    const collection = getCollection(filter);
    const seen = new Set();
    expect(collection.length).toBeGreaterThanOrEqual(6);
    for (let offset = 0; offset < collection.length; offset += 6) {
      const row = storyRow(collection, offset);
      expect(new Set(row).size).toBe(6);
      for (const item of row) seen.add(item.style);
    }
    expect(seen.size).toBe(collection.length);
  });
});
