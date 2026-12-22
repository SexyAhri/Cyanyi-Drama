import { workspacePath, WORKSPACE_QUERY_KEYS } from "@/lib/projects/workspace-url";
import { readPosition, validatedPosition } from "./workspace-position";
import { STUDIO_STAGE_IDS } from "./stage-state";
import type { StudioStageId, WorkspaceSnapshot } from "./types";

// An explicit destination or a history entry takes precedence over cross-visit resume.
export function workspaceParams(
  query: string | null,
  userId: string,
  snapshot: WorkspaceSnapshot,
) {
  const { project, readiness } = snapshot;
  const params = query === null
    ? validatedPosition(readPosition(userId, project.id), project.episodes.map(({ id }) => ({
        id, shots: readiness?.episodes[id]?.panels,
      })))
    : new URLSearchParams(query);
  for (const key of [...params.keys()]) {
    if (!WORKSPACE_QUERY_KEYS.some(allowed => allowed === key)) params.delete(key);
  }
  const requestedId = params.get("episode");
  const number = Number(params.get("ep"));
  params.delete("ep");
  const episode = project.episodes.find(item =>
    requestedId ? item.id === requestedId : item.episodeNumber === number,
  ) ?? project.episodes[0];
  if (!episode) return params;
  if (requestedId && requestedId !== episode.id) {
    for (const key of ["scene", "panel", "asset", "fromShot", "media", "preview"]) params.delete(key);
  }
  params.set("episode", episode.id);
  if (!STUDIO_STAGE_IDS.includes(params.get("stage") as StudioStageId)) params.set("stage", "writing");
  return params;
}

export function createWorkspaceHistory(userId: string, projectId: string) {
  const path = workspacePath(projectId);
  const legacy = "/projects/" + encodeURIComponent(projectId);
  const listeners = new Set<() => void>();

  function isCurrentProject() {
    return window.location.pathname === path || window.location.pathname === legacy;
  }

  function read(): string | null {
    if (!isCurrentProject()) return null;
    if (window.location.search) return window.location.search.slice(1);
    const entry = window.history.state?.studio;
    return entry?.userId === userId && entry.projectId === projectId && typeof entry.query === "string"
      ? entry.query : null;
  }

  function write(mode: "pushState" | "replaceState", params: URLSearchParams) {
    if (!isCurrentProject()) return;
    const query = params.toString();
    if (window.location.pathname === path && !window.location.search && read() === query) return;
    // Next.js carries its own router state forward for native history calls.
    window.history[mode]({ studio: { userId, projectId, query } }, "", path);
    listeners.forEach(notify => notify());
  }

  return {
    read,
    subscribe(notify: () => void) {
      listeners.add(notify);
      window.addEventListener("popstate", notify);
      return () => {
        listeners.delete(notify);
        window.removeEventListener("popstate", notify);
      };
    },
    push: (params: URLSearchParams) => write("pushState", params),
    replace: (params: URLSearchParams) => write("replaceState", params),
  };
}
