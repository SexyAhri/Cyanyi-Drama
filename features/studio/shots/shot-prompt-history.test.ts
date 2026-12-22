import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { promptDraftKey } from "./shot-prompt-drafts";
import { readPromptHistory, readPromptStyle, rememberPrompts, savePromptStyle } from "./shot-prompt-history";

const scope = { draftOwner: "creator", projectId: "production", episodeId: "episode", kind: "video" as const };
const key = promptDraftKey(scope, "8", "reference");

beforeEach(() => {
  const data = new Map<string, string>();
  vi.stubGlobal("window", { localStorage: {
    getItem: (name: string) => data.get(name) ?? null,
    setItem: (name: string, text: string) => data.set(name, text),
  } });
});
afterEach(() => vi.unstubAllGlobals());

describe("video prompt editing preferences", () => {
  it("shares the design style only with the same account on this browser", () => {
    expect(readPromptStyle("creator")).toBe("auto");
    expect(savePromptStyle("creator", "timeline")).toBe(true);
    expect(readPromptStyle("creator")).toBe("timeline");
    expect(readPromptStyle("other")).toBe("auto");
    expect(savePromptStyle(undefined, "narrative")).toBe(false);
    expect(readPromptStyle()).toBe("auto");
  });

  it("separates saved and unsaved versions by user, project, episode, shot and input mode", () => {
    const entries = [
      { source: "original", value: "渡口" },
      { source: "manual", value: "沈青走向渡口。" },
      { source: "draft", value: "沈青走过石阶。" },
      { source: "ai", value: "0–4秒｜中景\n沈青走过石阶，抬眼望向蒋三。" },
    ] as const;
    expect(rememberPrompts(key, [...entries])).toBe(true);
    expect(readPromptHistory(key)).toMatchObject([...entries].reverse());
    for (const other of [
      promptDraftKey({ ...scope, draftOwner: "other" }, "8", "reference"),
      promptDraftKey({ ...scope, projectId: "other" }, "8", "reference"),
      promptDraftKey({ ...scope, episodeId: "other" }, "8", "reference"),
      promptDraftKey(scope, "9", "reference"),
      promptDraftKey(scope, "8", "first-last"),
    ]) expect(readPromptHistory(other)).toEqual([]);
  });

  it("keeps twelve distinct versions and retains the previous version's provenance", () => {
    for (let i = 0; i < 20; i++) rememberPrompts(key, [
      { source: "original", value: String(i) },
      { source: "manual", value: String(i + 1) },
    ]);
    rememberPrompts(key, [{ source: "manual", value: "  " }]);
    const rows = readPromptHistory(key);
    expect(rows).toHaveLength(12);
    expect(rows[0]).toMatchObject({ source: "manual", value: "20" });
    expect(rows.at(-1)).toMatchObject({ source: "manual", value: "9" });
  });

  it("reports unavailable storage without throwing or claiming to save a version", () => {
    vi.stubGlobal("window", { get localStorage() { throw new Error("Unavailable"); } });
    expect(readPromptHistory(key)).toEqual([]);
    expect(rememberPrompts(key, [{ source: "ai", value: "new" }])).toBe(false);
    expect(readPromptStyle("creator")).toBe("auto");
    expect(savePromptStyle("creator", "narrative")).toBe(false);
  });
});
