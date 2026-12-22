import { describe, expect, it } from "vitest";

import { normalizeAuthRedirect } from "@/lib/auth/redirect";
import { PROJECT_ART_STYLES } from "./art-style";
import {
  createProjectHref,
  getProjectCreationIntent,
  projectLoginHref,
} from "./creation-intent";

describe("project creation links", () => {
  it("retains each preset through the login and registration return path", () => {
    for (const { id } of PROJECT_ART_STYLES) {
      const href = createProjectHref(id);
      const url = new URL(href, "https://example.com");
      const intent = getProjectCreationIntent(Object.fromEntries(url.searchParams));
      expect(intent).toEqual({ artStyle: id });

      const login = new URL(projectLoginHref(intent), url);
      expect(login.pathname).toBe("/login");
      expect(login.searchParams.has("artStyle")).toBe(false);
      const nextPath = normalizeAuthRedirect(login.searchParams.get("next"));
      expect(nextPath).toBe(href);
      expect(getProjectCreationIntent(new URL(nextPath, url).searchParams)).toEqual(intent);
    }
  });

  it("distinguishes ordinary navigation from opening a blank project", () => {
    expect(getProjectCreationIntent({ artStyle: "retro-hong-kong-cinema" })).toBeNull();
    expect(getProjectCreationIntent({ create: ["1", "0"] })).toBeNull();
    expect(projectLoginHref(null)).toBe("/login?next=/projects");
    expect(createProjectHref()).toBe("/projects?create=1");
    expect(getProjectCreationIntent({ create: "1" })).toEqual({});
  });

  it("only forwards a single preset ID and never forwards other user-supplied settings", () => {
    for (const artStyle of ["custom", "custom:我的画风", "unknown", ["chinese-ink", "realistic"]]) {
      const intent = getProjectCreationIntent({
        create: "1",
        artStyle,
        videoRatio: "16:9",
        next: "https://example.com",
      });
      expect(intent).toEqual({});
      expect(projectLoginHref(intent)).toBe("/login?next=%2Fprojects%3Fcreate%3D1");
    }
    const repeated = new URLSearchParams("create=1&artStyle=chinese-ink&artStyle=realistic");
    expect(getProjectCreationIntent(repeated)).toEqual({});
    repeated.append("create", "1");
    expect(getProjectCreationIntent(repeated)).toBeNull();
  });
});
