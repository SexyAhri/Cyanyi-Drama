import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { forgetPosition, projectDestination, readPosition, rememberPosition, validatedPosition } from "./workspace-position";

const project = { id: "12345678-abcd-4321-9876-1234567890ab", episodeSummaries: [{ id: "first", episodeNumber: 1, shots: 16 }] };
const href = "/projects/p-12345678abcd";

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
    const params = readPosition("owner", project.id);
    expect(params.toString()).toBe("episode=first&stage=shots&panel=third&media=image");
    expect(projectDestination("owner", project)).toEqual({
      href, episodeNumber: 1, stage: "shots", image: true, canvas: false,
    });
    expect(projectDestination("other", project)).toEqual({ href });
    expect(readPosition("owner", "another").size).toBe(0);
    expect(projectDestination("owner", { ...project, episodeSummaries: [] })).toEqual({ href });
    expect(validatedPosition(params, [{ id: "second", shots: 9 }]).size).toBe(0);
    forgetPosition("owner", project.id);
    expect(readPosition("owner", project.id).size).toBe(0);
    expect(projectDestination("owner", project)).toEqual({ href });
  });

  it.each(["shots", "assets", "audio"])("keeps the mobile shot preview through %s and clears stale targets", stage => {
    rememberPosition("owner", project.id, `episode=first&stage=${stage}&panel=third&media=image&fromShot=1&preview=1`);
    const params = readPosition("owner", project.id);
    expect(params.get("preview")).toBe("1");
    expect(params.has("fromShot")).toBe(stage !== "shots");
    const empty = validatedPosition(params, [{ id: "first", shots: 0 }]);
    expect(empty.has("panel")).toBe(false);
    expect(empty.has("preview")).toBe(false);
  });

  it("removes broken return links and accepts only valid workspace stages", () => {
    rememberPosition("owner", project.id, "episode=first&stage=assets&asset=actor&panel=third&fromShot=1");
    const empty = { ...project, episodeSummaries: [{ id: "first", episodeNumber: 1, shots: 0 }] };
    const params = readPosition("owner", project.id);
    expect(validatedPosition(params, empty.episodeSummaries).toString()).toBe("episode=first&stage=assets&asset=actor");
    expect(validatedPosition(params, [{ id: "first" }]).get("panel")).toBe("third");
    expect(validatedPosition(params, project.episodeSummaries).get("fromShot")).toBe("1");
    expect(projectDestination("owner", empty)).toMatchObject({ href, stage: "assets", episodeNumber: 1 });
    rememberPosition("owner", project.id, "episode=first&stage=invalid");
    expect(projectDestination("owner", project).stage).toBe("assets");
    vi.stubGlobal("window", {});
    expect(projectDestination("owner", project)).toEqual({ href });
  });

  it("filters legacy local positions again on read", () => {
    const key = JSON.stringify(["studio-position-v1", "owner", project.id]);
    window.localStorage.setItem(key, "episode=first&stage=storyboard&panel=third&scene=clip&view=canvas&settings=sound&task=job&preview=1");
    expect(readPosition("owner", project.id).toString()).toBe("episode=first&stage=storyboard&panel=third&scene=clip&view=canvas");
    window.localStorage.setItem(key, "episode=first&stage=unknown");
    expect(readPosition("owner", project.id).size).toBe(0);
  });
});
