import { describe, expect, it } from "vitest";

import { normalizeAuthRedirect } from "@/lib/auth/redirect";
import { workspaceLoginHref, workspacePath } from "./workspace-url";

const id = "8a7b6c5d-0123-4abc-89ab-1234567890ab";

describe("workspace links", () => {
  it("shortens canonical UUIDs while preserving legacy IDs", () => {
    expect(workspacePath(id)).toBe("/projects/p-8a7b6c5d0123");
    expect(workspacePath(id.toUpperCase())).toBe("/projects/" + id.toUpperCase());
    expect(workspacePath("demo-project")).toBe("/projects/demo-project");
    expect(workspacePath("team/demo?query")).toBe("/projects/team%2Fdemo%3Fquery");
  });

  it("keeps old deep links through login without propagating unrelated query fields", () => {
    const location = {
      episode: "episode-1", stage: "shots", scene: "scene-1", panel: "panel-1",
      asset: "asset-1", media: "image", view: "canvas", fromShot: "1", preview: "1",
      task: "task-1", run: "run-1", settings: "sound", configScope: "panel",
    };
    const login = new URL(workspaceLoginHref(id, {
      ...location, next: "//example.net", token: "private", ep: ["1", "2"],
    }), "https://studio.test");
    expect(login.pathname).toBe("/login");
    const next = new URL(normalizeAuthRedirect(login.searchParams.get("next")), login);
    expect(next.pathname).toBe("/projects/" + id);
    expect(Object.fromEntries(next.searchParams)).toEqual(location);
  });

  it("retains a short address with or without an episode selection", () => {
    const routeId = "p-8a7b6c5d0123";
    for (const ep of [undefined, "4"]) {
      const login = new URL(workspaceLoginHref(routeId, { ep }), "https://studio.test");
      expect(normalizeAuthRedirect(login.searchParams.get("next")))
        .toBe(workspacePath(id) + (ep ? "?ep=4" : ""));
    }
  });
});
