import { afterEach, describe, expect, it, vi } from "vitest";
import { createWorkspaceHistory, workspaceParams } from "./workspace-history";
import type { WorkspaceSnapshot } from "./types";

const projectId = "aabbccdd-1122-4321-a123-001122334455";
const path = "/projects/p-aabbccdd1122";
const snapshot = {
  project: { id: projectId, episodes: [
    { id: "first", episodeNumber: 1 }, { id: "fourth", episodeNumber: 4 },
  ] },
} as WorkspaceSnapshot;

afterEach(() => vi.unstubAllGlobals());

describe("workspace navigation", () => {
  it("keeps an explicit link separate from the project's last position", () => {
    vi.stubGlobal("window", { localStorage: { getItem: () => "episode=fourth&stage=shots&panel=shot&media=image" } });
    const resolve = (query: string | null) => Object.fromEntries(workspaceParams(query, "owner", snapshot));
    expect(resolve(null)).toEqual({ episode: "fourth", stage: "shots", panel: "shot", media: "image" });
    expect(resolve("ep=1&stage=writing")).toEqual({ episode: "first", stage: "writing" });
    expect(resolve("ep=4&stage=storyboard")).toEqual({ episode: "fourth", stage: "storyboard" });
    expect(resolve("episode=first&stage=audio&task=t&settings=sound&configScope=episode&extra=no")).toEqual({
      episode: "first", stage: "audio", task: "t", settings: "sound", configScope: "episode",
    });
    expect(resolve("episode=removed&stage=invalid&panel=p&scene=s&media=image&preview=1&asset=x&fromShot=1"))
      .toEqual({ episode: "first", stage: "writing" });
  });

  it("replaces long links and shot changes, pushes stages and restores each entry independently", () => {
    const location = { pathname: "/projects/" + projectId, search: "?episode=fourth&stage=shots&panel=one" };
    const events = new EventTarget();
    function navigate(state: unknown, _: string, url: string) {
      history.state = state;
      location.pathname = url;
      location.search = "";
    }
    const history = { state: null as unknown, replaceState: vi.fn(navigate), pushState: vi.fn(navigate) };
    vi.stubGlobal("window", Object.assign(events, { location, history }));
    const route = createWorkspaceHistory("owner", projectId);
    const notify = vi.fn();
    const stop = route.subscribe(notify);
    const params = workspaceParams(route.read(), "owner", snapshot);
    route.replace(params);
    expect(location).toEqual({ pathname: path, search: "" });
    params.set("panel", "two");
    route.replace(params);
    const shot = history.state;
    route.replace(params);
    expect(history.replaceState).toHaveBeenCalledTimes(2);
    params.set("stage", "assets");
    route.push(params);
    expect(history.pushState).toHaveBeenCalledOnce();
    expect(notify).toHaveBeenCalledTimes(3);
    expect(route.read()).toBe("episode=fourth&stage=assets&panel=two");
    history.state = shot;
    events.dispatchEvent(new Event("popstate"));
    expect(notify).toHaveBeenCalledTimes(4);
    expect(createWorkspaceHistory("owner", projectId).read()).toBe("episode=fourth&stage=shots&panel=two");
    expect(createWorkspaceHistory("other", projectId).read()).toBeNull();
    stop();
    events.dispatchEvent(new Event("popstate"));
    expect(notify).toHaveBeenCalledTimes(4);
    location.pathname = "/projects";
    route.replace(params);
    expect(location.pathname).toBe("/projects");
  });
});
