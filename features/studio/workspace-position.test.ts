import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { forgetPosition, projectDestination, rememberPosition } from "./workspace-position";

const project = { id: "project", episodeSummaries: [{ id: "first", episodeNumber: 1, shots: 16 }] };

describe("project resume", () => {
  beforeEach(() => {
    const entries = new Map<string, string>();
    vi.stubGlobal("window", { localStorage: {
      setItem: (key: string, value: string) => entries.set(key, value),
      removeItem: (key: string) => entries.delete(key),
      getItem: (key: string) => entries.get(key),
    } });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("keeps the owner's exact shot and mode, discarding actions and transient dialogs", () => {
    rememberPosition("owner", project.id, "episode=first&stage=shots&panel=third&media=image&run=r&task=t&settings=runtime&redirect=other");
    expect(projectDestination("owner", project).href).toBe("/projects/project?episode=first&stage=shots&panel=third&media=image");
    expect(projectDestination("other", project).href).toBe("/projects/project");
    expect(projectDestination("owner", { ...project, episodeSummaries: [] }).href).toBe("/projects/project");
    forgetPosition("owner", project.id);
    expect(projectDestination("owner", project).href).toBe("/projects/project");
  });
  it("removes broken return links and accepts only valid workspace stages", () => {
    rememberPosition("owner", project.id, "episode=first&stage=assets&asset=actor&panel=third&fromShot=1");
    const empty = { ...project, episodeSummaries: [{ id: "first", episodeNumber: 1, shots: 0 }] };
    expect(projectDestination("owner", empty).href).toBe("/projects/project?episode=first&stage=assets&asset=actor");
    rememberPosition("owner", project.id, "episode=first&stage=invalid");
    expect(projectDestination("owner", project).stage).toBe("assets");
    vi.stubGlobal("window", {});
    expect(projectDestination("owner", project).href).toBe("/projects/project");
  });
});
