import { afterEach, describe, expect, it, vi } from "vitest";
import { promptDraftKey, readPromptDraft, writePromptDraft } from "./shot-prompt-drafts";

const scope = { draftOwner: "creator", projectId: "production", episodeId: "episode", kind: "video" as const };
const draft = { original: "天桥", value: "两人沿天桥走下台阶" };
const key = promptDraftKey(scope, "8", "reference");

afterEach(() => vi.unstubAllGlobals());

describe("shot prompt drafts", () => {
  it("keeps tab-local edits isolated by author, episode, panel and generation mode until saved or discarded", () => {
    const data = new Map<string, string>();
    vi.stubGlobal("window", { sessionStorage: {
      getItem: (name: string) => data.get(name), setItem: (name: string, text: string) => data.set(name, text),
      removeItem: (name: string) => data.delete(name),
    } });
    writePromptDraft(key, draft);
    expect(readPromptDraft(promptDraftKey({ ...scope, draftOwner: "other" }, "8", "reference"))).toBeUndefined();
    expect(readPromptDraft(promptDraftKey({ ...scope, episodeId: "other" }, "8", "reference"))).toBeUndefined();
    expect(readPromptDraft(promptDraftKey({ ...scope, kind: "image" }, "8", "reference"))).toBeUndefined();
    expect(readPromptDraft(promptDraftKey(scope, "9", "reference"))).toBeUndefined();
    expect(readPromptDraft(promptDraftKey(scope, "8", "first-last"))).toBeUndefined();
    expect(readPromptDraft(key)).toEqual(draft);
    writePromptDraft(key);
    expect(readPromptDraft(key)).toBeUndefined();
    expect(data.size).toBe(0);
  });

  it("retains the editable draft across shot switches if session storage is disabled", () => {
    vi.stubGlobal("window", { get sessionStorage() { throw new Error("Storage unavailable"); } });
    writePromptDraft(key, draft);
    expect(readPromptDraft(key)).toEqual(draft);
    writePromptDraft(key);
    expect(readPromptDraft(key)).toBeUndefined();
  });
});
