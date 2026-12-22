import { isProjectArtStyleId, type ProjectArtStyleId } from "./art-style";

export type ProjectCreationIntent = { artStyle?: ProjectArtStyleId };

export function createProjectHref(artStyle?: ProjectArtStyleId) {
  const query = new URLSearchParams({ create: "1" });
  if (artStyle) query.set("artStyle", artStyle);
  return `/projects?${query}`;
}

export function getProjectCreationIntent(
  params: Record<string, string | string[] | undefined> | URLSearchParams,
): ProjectCreationIntent | null {
  function single(key: string) {
    if (!(params instanceof URLSearchParams)) return params[key];
    const values = params.getAll(key);
    return values.length === 1 ? values[0] : undefined;
  }
  if (single("create") !== "1") return null;
  const artStyle = single("artStyle");
  return isProjectArtStyleId(artStyle) ? { artStyle } : {};
}

export function projectLoginHref(intent: ProjectCreationIntent | null) {
  if (!intent) return "/login?next=/projects";
  return `/login?next=${encodeURIComponent(createProjectHref(intent.artStyle))}`;
}
