import type { ProjectRecord } from "@/lib/projects/types";
import { workspacePath } from "@/lib/projects/workspace-url";
import { STUDIO_STAGE_IDS } from "./stage-state";
import type { StudioStageId } from "./types";

function storageKey(userId: string, projectId: string) {
  return JSON.stringify(["studio-position-v1", userId, projectId]);
}

// Only navigation state is persisted. Never replay an action, task dialog, or arbitrary URL.
function position(query: string) {
  const input = new URLSearchParams(query);
  const stage = input.get("stage") as StudioStageId;
  const episode = input.get("episode");
  if (!STUDIO_STAGE_IDS.includes(stage) || !episode || episode.length > 160) return;
  const params = new URLSearchParams({ episode, stage });
  for (const key of ["panel", "scene", "asset"]) {
    const id = input.get(key);
    if (id && id.length <= 160 && (key !== "asset" || stage === "assets")) params.set(key, id);
  }
  if (input.get("media") === "image") params.set("media", "image");
  if (input.get("view") === "canvas") params.set("view", "canvas");
  if (params.has("panel") && (stage === "assets" || stage === "audio") && input.get("fromShot") === "1")
    params.set("fromShot", "1");
  if (input.get("preview") === "1" && (stage === "shots" || params.has("fromShot")))
    params.set("preview", "1");
  return params;
}

export function rememberPosition(userId: string, projectId: string, query: string) {
  const entry = position(query);
  if (!entry) return;
  try {
    window.localStorage.setItem(storageKey(userId, projectId), entry.toString());
  } catch {
    // Storage is optional. Direct project links still work.
  }
}

export function readPosition(userId: string, projectId: string): URLSearchParams {
  try {
    return position(window.localStorage.getItem(storageKey(userId, projectId)) ?? "") ?? new URLSearchParams();
  } catch {
    return new URLSearchParams();
  }
}

type EpisodeSummary = { id: string; shots?: number };

function matchPosition<T extends EpisodeSummary>(params: URLSearchParams, episodes: readonly T[]) {
  const id = params.get("episode");
  const episode = episodes.find(item => item.id === id);
  if (!episode) return;
  if (episode.shots === 0) {
    params = new URLSearchParams(params);
    params.delete("panel");
    params.delete("fromShot");
    params.delete("preview");
  }
  return { episode, params };
}

export function validatedPosition(params: URLSearchParams, episodes: readonly EpisodeSummary[]): URLSearchParams {
  return matchPosition(params, episodes)?.params ?? new URLSearchParams();
}

export function forgetPosition(userId: string, projectId: string) {
  try { window.localStorage.removeItem(storageKey(userId, projectId)); } catch { /* Storage disabled. */ }
}

export function projectDestination(userId: string, project: Pick<ProjectRecord, "id" | "episodeSummaries">) {
  const href = workspacePath(project.id);
  const match = matchPosition(readPosition(userId, project.id), project.episodeSummaries ?? []);
  if (!match) return { href };
  const { episode, params } = match;
  return {
    href, episodeNumber: episode.episodeNumber, stage: params.get("stage") as StudioStageId,
    canvas: params.has("view"), image: params.has("media"),
  };
}
