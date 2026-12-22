import type { VideoPromptOptions } from "@/lib/media/video-prompt-options";

export type PromptStyle = VideoPromptOptions["style"];
export type PromptVersion = {
  source: "original" | "manual" | "ai" | "draft";
  value: string;
  at: number;
};

export function readPromptStyle(owner?: string): PromptStyle {
  if (!owner || typeof window === "undefined") return "auto";
  try {
    const style = window.localStorage.getItem("video-prompt-style:" + owner);
    if (style === "narrative" || style === "timeline") return style;
  } catch { /* A private window may block storage. */ }
  return "auto";
}

export function savePromptStyle(owner: string | undefined, style: PromptStyle) {
  if (!owner) return false;
  try {
    window.localStorage.setItem("video-prompt-style:" + owner, style);
    return true;
  } catch {
    return false;
  }
}

const historyKey = (draftKey: string) => "video-prompt-history:" + draftKey;
const maxVersions = 12;

export function readPromptHistory(key: string): PromptVersion[] {
  try {
    const rows: unknown = JSON.parse(window.localStorage.getItem(historyKey(key)) ?? "[]");
    if (Array.isArray(rows)) return rows.filter(row => row && typeof row.value === "string" &&
      Number.isFinite(row.at) && ["original", "manual", "ai", "draft"].includes(row.source)).slice(0, maxVersions);
  } catch { /* Invalid or unavailable browser storage. */ }
  return [];
}

// Add the previous saved text, any draft being replaced, then the accepted result.
// Only run after a successful server save or an explicit restore.
export function rememberPrompts(key: string, entries: Omit<PromptVersion, "at">[]) {
  let versions = readPromptHistory(key);
  for (const entry of entries) {
    if (!entry.value.trim() || versions[0]?.value === entry.value) continue;
    versions = versions.filter(item => item.value !== entry.value);
    versions.unshift({ ...entry, at: Date.now() });
  }
  try {
    window.localStorage.setItem(historyKey(key), JSON.stringify(versions.slice(0, maxVersions)));
    return true;
  } catch {
    return false;
  }
}
