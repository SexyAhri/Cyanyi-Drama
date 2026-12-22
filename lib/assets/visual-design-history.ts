import { parseAssetVisualProfile, type AssetVisualProfile } from "./visual-profile";

export const historyLimit = 12;

export function profileSummary(profile: AssetVisualProfile) {
  const { updatedAt, source, model, spec } = profile;
  return { version: 1 as const, updatedAt, source, model, spec };
}

// Keep a bounded, non-recursive list without prompt traces or raw model output.
export function savedVersions(raw: unknown) {
  if (!raw || typeof raw !== "object" || !("history" in raw) || !Array.isArray(raw.history)) return [];
  return raw.history.slice(0, historyLimit).flatMap((item: unknown) => {
    const profile = parseAssetVisualProfile(item);
    return profile ? [profileSummary(profile)] : [];
  });
}

export function serializeVisualRevision(raw: unknown, profile: AssetVisualProfile) {
  const previous = parseAssetVisualProfile(raw);
  const history = previous
    ? [profileSummary(previous), ...savedVersions(raw)].slice(0, historyLimit)
    : [];
  return JSON.stringify({ ...profile, history });
}
