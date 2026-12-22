import type { ShotMediaKind } from "./shot-view-model";

export type PromptDraft = { original: string; value: string };
export type DraftScope = {
  draftOwner?: string;
  projectId: string;
  episodeId: string;
  kind: ShotMediaKind;
};

// Drafts live for this tab, independently of the short-lived API response cache.
const fallback = new Map<string, PromptDraft>();

// The native textarea normalizes CRLF to LF. Workflow edits address the original UTF-16 string.
export function selectedPromptRange(source: string, selectionStart: number, selectionEnd: number) {
  if (selectionStart >= selectionEnd) return;
  let start = selectionStart;
  let end = selectionEnd;
  for (let i = source.indexOf("\r\n"); i >= 0 && i < end; i = source.indexOf("\r\n", i + 2)) {
    if (i < start) start++;
    end++;
  }
  if (source.slice(start, end).trim()) return { start, end };
}

export function promptDraftKey(scope: DraftScope, panelId: string, mode: "reference" | "first-last") {
  return JSON.stringify(["shot-prompt-v1", scope.draftOwner, scope.projectId, scope.episodeId, panelId, scope.kind, mode]);
}

export function readPromptDraft(key: string): PromptDraft | undefined {
  if (typeof window === "undefined") return;
  if (fallback.has(key)) return fallback.get(key);
  try {
    const raw = window.sessionStorage.getItem(key);
    if (!raw) return;
    const item: unknown = JSON.parse(raw);
    if (item && typeof item === "object" && "original" in item && "value" in item &&
        typeof item.original === "string" && typeof item.value === "string")
      return { original: item.original, value: item.value };
  } catch {
    // The browser may block session storage.
  }
}

// A previous editor can finish saving after a switch away and back to this shot.
export function isCurrentPromptDraft(key: string, submitted?: PromptDraft) {
  const current = readPromptDraft(key);
  return current?.value === submitted?.value && current?.original === submitted?.original;
}

export function writePromptDraft(key: string, draft?: PromptDraft) {
  fallback.delete(key);
  try {
    if (draft) window.sessionStorage.setItem(key, JSON.stringify(draft));
    else window.sessionStorage.removeItem(key);
  } catch {
    if (draft) fallback.set(key, draft);
  }
}
