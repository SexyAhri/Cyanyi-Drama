import { afterEach, describe, expect, it, vi } from "vitest";
import { isCurrentPromptDraft, promptDraftKey, readPromptDraft, selectedPromptRange, writePromptDraft } from "./shot-prompt-drafts";

const scope = { draftOwner: "creator", projectId: "production", episodeId: "episode", kind: "video" as const };
const draft = { original: "天桥", value: "两人沿天桥走下台阶" };
const key = promptDraftKey(scope, "8", "reference");

afterEach(() => vi.unstubAllGlobals());

describe("shot prompt drafts", () => {
  it("maps native offsets to the original draft across emoji, CRLF and repeated text", () => {
    const raw = "  🎬\r\n沈青停步。\r\n沈青停步。\r\n按住剑柄。  ";
    const native = raw.replaceAll("\r\n", "\n");
    const range = selectedPromptRange(raw, native.lastIndexOf("沈青"), native.indexOf("剑柄"));
    expect(range).toBeDefined();
    expect(raw.slice(range!.start, range!.end)).toBe("沈青停步。\r\n按住");
    expect(raw.slice(0, range!.start)).toBe("  🎬\r\n沈青停步。\r\n");
    expect(raw.slice(range!.end)).toBe("剑柄。  ");
    expect(selectedPromptRange(raw, 4, 5)).toBeUndefined();
    expect(selectedPromptRange(raw, 5, 5)).toBeUndefined();
  });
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

  it("keeps a newer draft when an older save finishes after switching shots", () => {
    vi.stubGlobal("window", { get sessionStorage() { throw new Error("Storage unavailable"); } });
    writePromptDraft(key, draft);
    expect(isCurrentPromptDraft(key, draft)).toBe(true);
    writePromptDraft(key, { ...draft, value: "两人停在楼梯口" });
    expect(isCurrentPromptDraft(key, draft)).toBe(false);
    expect(isCurrentPromptDraft(key)).toBe(false);
    writePromptDraft(key, { ...draft, original: "镜头已更新" });
    expect(isCurrentPromptDraft(key, draft)).toBe(false);
    writePromptDraft(key);
    expect(isCurrentPromptDraft(key)).toBe(true);
  });

  it("retains the editable draft across shot switches if session storage is disabled", () => {
    vi.stubGlobal("window", { get sessionStorage() { throw new Error("Storage unavailable"); } });
    writePromptDraft(key, draft);
    expect(readPromptDraft(key)).toEqual(draft);
    writePromptDraft(key);
    expect(readPromptDraft(key)).toBeUndefined();
  });
});
