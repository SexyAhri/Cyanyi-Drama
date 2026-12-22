import { describe, expect, it, vi } from "vitest";

import { appendStoryOutlines } from "./story-extension";
import { createProductionDeliverable } from "./deliverables";
import { extensionAction, extensionDefaults, extensionProposal, extensionRangeIssues, parseEpisodeNumber } from "./story-extension-contract";
import { StoryPackageSchema } from "./story-package-contract";
import { makePackage } from "./story-package-test-fixture";

const previous = vi.hoisted(() => ({ findFirst: vi.fn(), update: vi.fn() }));
vi.mock("@/lib/server/prisma", () => ({
  prisma: {
    project: { findFirst: async () => ({ id: "project" }) },
    $transaction: (work: (tx: unknown) => unknown) => work({
      productionDeliverable: {
        ...previous,
        create: async ({ data }: { data: object }) => ({
          ...data, createdAt: new Date(), updatedAt: new Date(), cost: 0, approvalGates: [], dependencies: [],
        }),
      },
    }),
  },
}));

const batch = extensionProposal.parse({
  continuity: "第20集器物的来源已经查明。", arc: "阿青追查新订单的来路。",
  episodeOutlines: [21, 22, 23].map(episodeNumber => ({
    episodeNumber, title: "来客" + episodeNumber, summary: "阿青收下一个陌生人的订单。" + episodeNumber,
    plantedClue: "订单上的墨迹", payoff: "旧工坊的印记", endingHook: "印记出现重影。",
    questionRaised: "谁按下印章？", promisedPayoff: "找出第二个送信人。",
  })),
});

describe("incremental series plans", () => {
  it.each([
    ["一", 1], ["两", 2], ["十", 10], ["十一", 11], ["二十", 20], ["九十九", 99],
    ["一百", 100], ["一百零一", 101], ["一〇一", 101], ["一百一十", 110], ["一百二十", 120],
    ["一百二十三", 123], ["两百零三", 203], ["一千零一十", 1010], ["008", 8], ["120", 120],
  ] as const)("reads episode number %s", (value, expected) => {
    expect(parseEpisodeNumber(value)).toBe(expected);
  });

  it.each(["", "零", "0", "1.5", "-1", "1e2", "1百", "二十3", "十十", "百", "一百二", "一百零",
    "一百零零一", "一百一百", "一百零二十", "第10集", "2147483648"])("rejects invalid number %s", value => {
    expect(parseEpisodeNumber(value)).toBeUndefined();
  });

  const input = {
    department: "development", deliverableType: "story_bible", title: "新策划", scopeType: "project",
    scopeId: "project", payload: { storyPackage: makePackage() },
  };
  it.each(["approved", "locked"])("does not retire a %s package on draft creation", async status => {
    previous.findFirst.mockResolvedValueOnce({ id: "active", version: 3, status });
    const result = await createProductionDeliverable("owner", "project", input);
    expect(result).toMatchObject({ version: 4, status: "draft" });
    expect(previous.update).not.toHaveBeenCalled();
  });

  it("prevents ordinary draft creation from forging a server adoption or rollback record", async () => {
    for (const key of ["adoption", "extension"]) {
      await expect(createProductionDeliverable("owner", "project", { ...input, payload: { [key]: {} } }))
        .rejects.toThrow("只能由服务端生成");
    }
  });

  it("keeps an existing plan intact and appends a selected prefix with its hooks and volume", () => {
    const story = makePackage();
    const original = structuredClone(story);
    const next = appendStoryOutlines(story, batch, 2);
    expect(StoryPackageSchema.parse(next)).toEqual(next);
    expect(next.format.episodeCount).toBe(22);
    expect(next.episodeOutlines.slice(0, 20)).toEqual(story.episodeOutlines);
    expect(next.hooks.at(-1)).toMatchObject({ episodeNumber: 22, hook: "印记出现重影。" });
    expect(next.volumes.at(-1)).toMatchObject({ volume: 3, episodeRange: "21-22" });
    expect(next.firstEpisode).toEqual(story.firstEpisode);
    expect(next.characters).toEqual(story.characters);
    expect(story).toEqual(original);
  });

  it("rejects omissions, duplicates and attempts to replace earlier episodes", () => {
    expect(extensionRangeIssues(batch, 21, 3)).toEqual([]);
    expect(extensionRangeIssues(batch, 21, 2)).toHaveLength(1);
    expect(extensionRangeIssues(batch, 20, 3)).toHaveLength(1);
    const copy = structuredClone(batch);
    copy.episodeOutlines[1].episodeNumber = 21;
    expect(extensionRangeIssues(copy, 21, 3)).toHaveLength(1);
    expect(extensionAction.safeParse({ action: "append", proposal: copy, count: 1 }).success).toBe(false);
  });

  it("distinguishes targets and additional episodes and permits long-running series", () => {
    expect(extensionDefaults("保留前20集，扩到80集", 20)).toEqual({ target: 80, count: 5, mode: "continue" });
    expect(extensionDefaults("从20集扩写到120集，先追加3集", 20)).toEqual({ target: 120, count: 3, mode: "continue" });
    expect(extensionDefaults("全剧二十集，扩写到一百二十集，本次先追加三集", 20)).toEqual({ target: 120, count: 3, mode: "continue" });
    expect(extensionDefaults("扩写至一百零一集，先追加三集", 100)).toEqual({ target: 101, count: 1, mode: "continue" });
    expect(extensionDefaults("扩写到2三集", 20, 50)).toEqual({ target: 50, count: 5, mode: "continue" });
    expect(extensionDefaults("全剧20集，扩到八十集，先试排三集", 20)).toEqual({ target: 80, count: 3, mode: "continue" });
    expect(extensionDefaults("番外加2集", 20)).toEqual({ target: 22, count: 2, mode: "extra" });
    expect(extensionDefaults("全剧20集，再追加十集", 20)).toEqual({ target: 30, count: 5, mode: "continue" });
    expect(extensionDefaults("开启下一季", 99, 120)).toEqual({ target: 120, count: 5, mode: "season" });
    expect(extensionDefaults("", 59, 60)).toEqual({ target: 60, count: 1, mode: "continue" });
  });
});
