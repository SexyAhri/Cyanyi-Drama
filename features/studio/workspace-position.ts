import type { ProjectRecord } from "@/lib/projects/types";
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
  return { episode, stage, params };
}

export function rememberPosition(userId: string, projectId: string, query: string) {
  const entry = position(query);
  if (!entry) return;
  try {
    window.localStorage.setItem(storageKey(userId, projectId), entry.params.toString());
  } catch {
    // Storage is optional. Direct project links still work.
  }
}

export function forgetPosition(userId: string, projectId: string) {
  try { window.localStorage.removeItem(storageKey(userId, projectId)); } catch { /* Storage disabled. */ }
}

export function projectDestination(userId: string, project: Pick<ProjectRecord, "id" | "episodeSummaries">) {
  const root = "/projects/" + encodeURIComponent(project.id);
  try {
    const entry = position(window.localStorage.getItem(storageKey(userId, project.id)) ?? "");
    const episode = project.episodeSummaries?.find(item => item.id === entry?.episode);
    if (entry && episode) {
      if (!episode.shots) {
        entry.params.delete("panel");
        entry.params.delete("fromShot");
      }
      return {
        href: root + "?" + entry.params, episodeNumber: episode.episodeNumber, stage: entry.stage,
        canvas: entry.params.has("view"), image: entry.params.has("media"),
      };
    }
  } catch { /* Storage disabled. */ }
  return { href: root };
}
