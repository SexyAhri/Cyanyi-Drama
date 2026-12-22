import { describe, expect, it } from "vitest";

import { isEpisodeTargetDurationSeconds } from "@/lib/episodes/episode-duration";
import { getProjectCreationIntent } from "@/lib/projects/creation-intent";
import { systemPreferences } from "@/lib/settings/creative-preferences";
import { resolveCreationSettings } from "./create-project-dialog";

const personal = {
  ...systemPreferences,
  artStyle: "chinese-mural",
  videoRatio: "16:9",
  videoResolution: "1080p",
  episodeTargetDurationSeconds: 90,
  videoModel: "channel::model",
} as const;

describe("project creation settings", () => {
  it("submits only the four displayed production settings", () => {
    expect(resolveCreationSettings(personal, {}, null)).toEqual({
      artStyle: "chinese-mural",
      videoRatio: "16:9",
      videoResolution: "1080p",
      episodeTargetDurationSeconds: 90,
    });
  });

  it("respects a homepage art style and allows changing it again in the form", () => {
    const intent = getProjectCreationIntent({ create: "1", artStyle: "2d-3d-anime" });
    expect(resolveCreationSettings(personal, intent ?? {}, null).artStyle).toBe("2d-3d-anime");
    const edited = { ...intent, artStyle: "dark-fantasy-cg", videoRatio: "9:16", videoResolution: "720p" } as const;
    expect(resolveCreationSettings(personal, edited, "120")).toEqual({
      ...edited,
      episodeTargetDurationSeconds: 120,
    });
  });

  it.each(["", "59", "90.5", "181"])("keeps invalid duration %j invalid instead of reverting to the preference", value => {
    const settings = resolveCreationSettings(personal, {}, value);
    expect(isEpisodeTargetDurationSeconds(settings.episodeTargetDurationSeconds)).toBe(false);
  });
});
