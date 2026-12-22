export type AssetKind = "character" | "location" | "prop";
export type VisualLink = { id: string; kind: AssetKind; name: string; cue?: string };
export type ShotBindings = { links: VisualLink[]; manual?: boolean; explicitProps?: string[]; pending?: string[] };
const identity = { select: { id: true, name: true }, orderBy: { id: "asc" } } as const;
export const registrySelect = { characters: identity, locations: identity, props: identity };
type Identity = { id: string; name: string };
export function projectRegistry(project?: { characters?: Identity[]; locations?: Identity[]; props?: Identity[] }): VisualLink[] {
  return [
    ...(project?.characters ?? []).map(({ id, name }) => ({ id, name, kind: "character" as const })),
    ...(project?.locations ?? []).map(({ id, name }) => ({ id, name, kind: "location" as const })),
    ...(project?.props ?? []).map(({ id, name }) => ({ id, name, kind: "prop" as const })),
  ];
}

type Shot = {
  characters?: string[]; props?: string[]; locationName?: string | null;
  worldContext?: Record<string, unknown>;
};

export function readContext(value?: string | null): Record<string, unknown> {
  try {
    const parsed = value && JSON.parse(value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch { return {}; }
}

export function readBindings(context: Record<string, unknown>): ShotBindings {
  const data = context.assetBindings as Partial<ShotBindings> | undefined;
  return {
    links: Array.isArray(data?.links) ? data.links.filter(item => item && typeof item.id === "string" &&
      typeof item.name === "string" && ["character", "location", "prop"].includes(item.kind) &&
      (item.cue === undefined || typeof item.cue === "string")) : [],
    ...(data?.manual === true && { manual: true }),
    ...(Array.isArray(data?.pending) && { pending: data.pending.filter(name => typeof name === "string") }),
    ...(Array.isArray(data?.explicitProps) && { explicitProps: data.explicitProps.filter(name => typeof name === "string") }),
  };
}

export function shotUses(shot: Shot, link: Pick<VisualLink, "kind" | "name">) {
  if (link.kind === "location") return shot.locationName === link.name;
  return !!(link.kind === "character" ? shot.characters : shot.props)?.includes(link.name);
}

export function bindRegistry(shot: Shot, registry: VisualLink[], previous: VisualLink[] = []) {
  return registry.filter(item => shotUses(shot, item)).map(({ id, kind, name }) =>
    previous.find(link => link.id === id && link.kind === kind && link.name === name) ?? { id, kind, name });
}

/** Only a server-side review may author synchronized cues. A round trip through the editor
 * must neither import arbitrary bindings nor resurrect an asset the user removed. */
export function preserveShotBindings(shot: Shot, existing: {
  worldContextJson: string | null; propsJson?: string | null;
} | undefined, changed: boolean, registry?: VisualLink[], manualEdit = true) {
  const context = { ...shot.worldContext };
  delete context.assetBindings;
  const old = readBindings(readContext(existing?.worldContextJson));
  const links = registry ? bindRegistry(shot, registry, old.links) : old.links.filter(link => shotUses(shot, link));
  const manual = old.manual || (manualEdit && changed);
  const editedProps = manualEdit && (existing?.propsJson !== undefined
    ? JSON.stringify(shot.props ?? []) !== (existing.propsJson ?? "[]")
    : !existing && !!shot.props?.length);
  const generated = !manualEdit && Array.isArray(context.explicitShotProps)
    ? context.explicitShotProps.filter((name): name is string => typeof name === "string" && !!shot.props?.includes(name)) : undefined;
  delete context.explicitShotProps;
  const explicitProps = editedProps ? shot.props ?? [] : generated ?? old.explicitProps;
  if (links.length || manual || explicitProps || old.pending?.length) {
    context.assetBindings = { links, ...(manual && { manual }), ...(explicitProps && { explicitProps }),
      ...(old.pending?.length && { pending: old.pending }) };
  }
  return Object.keys(context).length ? context : undefined;
}

export function withVisualCues<T extends { prompt: string }>(segments: T[], value?: string | null) {
  const cues = readBindings(readContext(value)).links.flatMap(link => link.cue ? [link.cue] : []);
  if (!cues.length) return segments;
  return segments.map(segment => {
    const missing = cues.filter(cue => !segment.prompt.includes(cue));
    return missing.length ? { ...segment, prompt: [segment.prompt, "沿用已确认的外观，动作与构图以本镜为准", ...missing].join("\n") } : segment;
  });
}
