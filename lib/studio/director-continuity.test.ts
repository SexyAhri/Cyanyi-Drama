import { describe, expect, it } from "vitest";
import { makePackage } from "@/lib/production/story-package-test-fixture";
import { continuityAction, locateIssues, requestedReviewRange, reviseExcerpt, sampleScripts, surroundingLines } from "./director-continuity-contract";
import { projectMemories, relevantMemory } from "./director-continuity-memory";

const full = new Map([[1, "傍晚\n他把钥匙递给船夫。"], [2, "同夜\n钥匙还在他的手里。\n船夫登岸。"]]);
const scripts = sampleScripts([...full].map(([episode, text]) => ({ episode, text })));
const issue = {
  category: "props", severity: "error", episode: 2, relatedEpisode: 1, evidence: "他把钥匙递给船夫。",
  original: "钥匙还在他的手里。", replacement: "他伸出空手。", reason: "钥匙已经交给船夫。",
} as const;

describe("director continuity", () => {
  it("opens the requested range and shows numbered lines around evidence", () => {
    expect(requestedReviewRange("检查前二十集剧情逻辑")).toEqual([1, 20]);
    expect(requestedReviewRange("检查第 7 集至第 11 集")).toEqual([7, 11]);
    expect(requestedReviewRange("第九十九集到第一百零二集")).toEqual([99, 102]);
    expect(requestedReviewRange("Review episodes 8–21")).toEqual([8, 21]);
    expect(requestedReviewRange("检查全剧")).toBeUndefined();
    expect(surroundingLines(full.get(2)!, 2)[1]).toEqual({ line: 2, content: issue.original });
    expect(() => surroundingLines(full.get(1)!, 5)).toThrow(/原文行/);
  });
  it("anchors both excerpts to real episode lines and revises only the second sentence", () => {
    expect(locateIssues([issue], scripts, full)).toEqual([{ ...issue, line: 2, relatedLine: 2 }]);
    expect(reviseExcerpt(full.get(2)!, issue.original, issue.replacement)).toBe("同夜\n他伸出空手。\n船夫登岸。");
  });
  it("rejects fabricated or ambiguous evidence and overlapping matches", () => {
    expect(() => locateIssues([{ ...issue, relatedEpisode: 3 }], scripts, full)).toThrow(/证据/);
    expect(() => reviseExcerpt("哈哈哈", "哈哈", "停")).toThrow(/唯一/);
    expect(() => reviseExcerpt("主角主角", "主角", "配角")).toThrow(/唯一/);
  });
  it("never invents coverage of skipped passages or bridges two excerpts", () => {
    const short = sampleScripts([{ episode: 1, text: "开始跳过结束" }], 4);
    expect(short[0]).toEqual({ episode: 1, excerpts: ["开始", "结束"], sampled: true });
    expect(() => locateIssues([issue], short, full)).toThrow(/证据/);
  });
  it("validates scope and rejects signed-off source IDs in client undo requests", () => {
    expect(continuityAction.safeParse({ action: "undo", revision: "a".repeat(64), episode: 2, parentId: "crafted" }).success).toBe(false);
    expect(continuityAction.safeParse({ action: "apply", revision: "b".repeat(64), episode: 2,
      original: "原文", replacement: "   " }).success).toBe(false);
  });
  it("keeps planning, current script and asset evidence distinct and respects the chat budget", () => {
    const project: Parameters<typeof projectMemories>[0] = {
      config: null, props: [{ name: "钥匙", summary: "铜制" }], characters: [], locations: [],
      productionDeliverables: [{ id: "adopted", version: 5, payload: JSON.parse(JSON.stringify({
        packageFormat: "cyanyi-story-package-v1", adoption: { episodeIds: ["a"] },
        storyPackage: makePackage(), setup: { pacing: "紧凑" },
      })) }],
      episodes: [{
        id: "a", episodeNumber: 1, name: "渡口", description: null, activeSourceId: "v1", activeSourceKind: "original",
        novelText: full.get(1)!, storyboard: null, editorProject: null,
        _count: { clips: 0, shots: 0, voiceLines: 0, audioTracks: 0, mediaTasks: 0, assetReferences: 0, productionDeliverables: 0 },
      }],
    };
    const entries = projectMemories(project);
    expect(entries).toContainEqual(expect.objectContaining({ category: "preferences", origin: "plan", version: 5, text: "紧凑" }));
    expect(entries).toContainEqual(expect.objectContaining({ category: "props", origin: "script", episode: 1, line: 2 }));
    expect(entries.some(e => e.episode === 2)).toBe(false);
    const summary = relevantMemory(entries, "钥匙这个道具在谁手里？", 600);
    expect(JSON.stringify(summary).length).toBeLessThanOrEqual(600);
    expect(summary[0].text).toContain("钥匙");
  });
});
