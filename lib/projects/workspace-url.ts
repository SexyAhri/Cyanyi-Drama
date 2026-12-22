const PROJECT_UUID = /^([0-9a-f]{8})-([0-9a-f]{4})-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export const WORKSPACE_QUERY_KEYS = [
  "ep", "stage", "task", "run", "episode", "panel", "scene", "asset",
  "media", "view", "preview", "fromShot", "settings", "configScope",
] as const;

export function workspacePath(projectId: string): string {
  const match = PROJECT_UUID.exec(projectId);
  return match
    ? `/projects/p-${match[1]}${match[2]}`
    : `/projects/${encodeURIComponent(projectId)}`;
}

export function workspaceLoginHref(
  routeId: string,
  params: Record<string, string | string[] | undefined>,
) {
  const query = new URLSearchParams();
  for (const key of WORKSPACE_QUERY_KEYS) {
    const value = params[key];
    if (typeof value === "string" && value) query.set(key, value);
  }
  const path = `/projects/${encodeURIComponent(routeId)}`;
  const next = query.size ? `${path}?${query}` : path;
  return `/login?next=${encodeURIComponent(next)}`;
}
