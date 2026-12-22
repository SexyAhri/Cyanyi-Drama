import { describe, expect, it } from "vitest";
import { directorIntent, isProjectQuestion, requestedEpisode } from "./director-intent";
import { extensionDefaults } from "@/lib/production/story-extension-contract";
import { getStudioAgentIntent } from "./agent-runtime";

describe("director requests", () => {
  it.each(["检查跨集道具和造型", "核对全剧口型", "制作检查", "同步外观提示"])("opens linkage review for %s", text => {
    expect(directorIntent(text, true)).toBe("linkage");
  });
  it.each([
    "全剧策划包现在只有20集，怎么加后面几十集策划包呢",
    "帮我把这部剧扩展到 80 集，前面 20 集不要动",
    "请追加分集大纲，从第 21 集开始写",
    "Extend the outline to 60 episodes",
    "生成后续策划包，扩到八十集，先试排三集",
    "全剧扩写至一百零一集",
  ])("routes extension requests to review without starting a rewrite — %s", text => {
    expect(directorIntent(text, true)).toBe("extension");
    expect(getStudioAgentIntent(text)).toBeNull();
  });
  it("distinguishes discussion, continuation, revision, planning and task controls", () => {
    expect(directorIntent("只讨论，如果扩到 80 集怎么处理？")).toBeUndefined();
    expect(directorIntent("续写第21集")).toBeUndefined();
    expect(directorIntent("帮我续写第 21 集的正文")).toBeUndefined();
    expect(directorIntent("一集内容扩写到90秒")).toBeUndefined();
    expect(directorIntent("把第 3 集扩展到 1200 字")).toBeUndefined();
    expect(directorIntent("全剧扩写到一百二十集")).toBe("extension");
    expect(isProjectQuestion("帮我生成全剧策划包")).toBe(false);
    expect(getStudioAgentIntent("续写第21集")).toBe("start_original_episode_generation");
    expect(directorIntent("这个镜头太平淡了，帮我增加压迫感", true)).toBe("shot");
    expect(directorIntent("这个镜头太平淡了，帮我增加压迫感", false)).toBeUndefined();
    expect(directorIntent("帮我检查前20集有没有剧情漏洞")).toBe("continuity");
    expect(directorIntent("帮我把第 3 集制作到分镜图片完成，视频先不要生成")).toBe("production");
    expect(directorIntent("帮我安排制作，先不要用生图和视频生成")).toBe("production");
    expect(directorIntent("重试失败的媒体任务")).toBeUndefined();
    expect(isProjectQuestion("全剧已有多少集？")).toBe(true);
    expect(isProjectQuestion("这个镜头是否合适")).toBe(false);
  });
  it("extracts bilingual episode targets without treating the series length as a target episode", () => {
    expect(requestedEpisode("第三十集")).toBe(30);
    expect(requestedEpisode("第 101 集")).toBe(101);
    expect(requestedEpisode("第一百零一集")).toBe(101);
    expect(requestedEpisode("Episode 71")).toBe(71);
    expect(requestedEpisode("共 80 集")).toBeUndefined();
    expect(extensionDefaults("保留前20集，扩到八十集，先试排三集", 20)).toMatchObject({ target: 80, count: 3 });
  });
});
