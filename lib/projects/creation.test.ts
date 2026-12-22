import { describe, expect, it } from "vitest";
import { defaultProjectSettings, projectCreationSettings } from "./creation";

describe("initial project settings", () => {
  it("accepts defaults or just one override and rejects runtime or provider fields", () => {
    expect(projectCreationSettings.parse(defaultProjectSettings)).toEqual(defaultProjectSettings);
    expect(projectCreationSettings.parse({ videoRatio: "16:9" })).toEqual({ videoRatio: "16:9" });
    for (const input of [
      { artStyle: "unknown" }, { videoRatio: "tall" }, { videoResolution: "other" },
      { episodeTargetDurationSeconds: 30 }, { episodeTargetDurationSeconds: 180.5 },
      { videoModel: "not-a-project-field-here" }, { projectId: "other" },
    ]) expect(projectCreationSettings.safeParse(input).success).toBe(false);
  });
});
