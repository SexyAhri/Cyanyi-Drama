import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { PROJECT_ART_STYLES } from "@/lib/projects/art-style";

it("ships a distinct WebP preview for every built-in art style", () => {
  const previews = PROJECT_ART_STYLES.map(({ id }) => {
    const file = readFileSync(join(process.cwd(), "public", "art-styles", id + ".webp"));
    expect(file.toString("ascii", 8, 12), id).toBe("WEBP");
    return file.toString("base64");
  });
  expect(new Set(previews).size).toBe(PROJECT_ART_STYLES.length);
});
