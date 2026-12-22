import type { AssetKind } from "@/lib/production/visual-bindings";

export type LinkageTarget = { kind: AssetKind; assetId: string };
export type LinkageIssue = {
  area: "props" | "appearance" | "lighting" | "transition" | "frame" | "voice" | "lipsync" | "source";
  message: string; review: boolean;
};
export type LinkageRow = {
  id: string;
  episodeId: string;
  episode: number;
  sceneId: string;
  scene: number;
  shot: number;
  description: string;
  media: number;
  blocked?: string;
  added: string[];
  removed: string[];
  cues: { name: string; before: string; after: string }[];
  issues: LinkageIssue[];
};

export type LinkagePreview = { revision: string; rows: LinkageRow[] };
export type LinkageScope = "shot" | "scene" | "episode" | "series";
export type LinkageMode = "repair" | "sync";
export function inScope(row: LinkageRow, anchor: LinkageRow, scope: LinkageScope) {
  if (scope === "series") return true;
  if (row.episodeId !== anchor.episodeId) return false;
  if (scope === "episode") return true;
  return scope === "scene" ? row.sceneId === anchor.sceneId : row.id === anchor.id;
}

export function canApply(row: LinkageRow, mode: LinkageMode) {
  return !row.blocked && !!(row.added.length || row.removed.length || (mode === "sync" && row.cues.length));
}
