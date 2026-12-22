import { describe, expect, it, vi } from "vitest";
import { generateStoryPackageFirstEpisode, type StoryPhaseRunner } from "./story-package-phases";
import { makePackage, phaseResponses } from "./story-package-test-fixture";
import { validateFirstEpisode } from "./story-package-generation";
import { buildSceneReferenceSlots } from "./story-scene-references";
import type { StoryProductionConstraints } from "./story-quality-contract";

function fixture() {
  const story = makePackage();
  story.props = ["旧棉袄", "旧木桌", "登记本与铅笔", "布包"].map(name => ({ ...story.props[0], name }));
  story.locations[0].name = "亲戚家屋与门前";
  story.firstEpisode.scenes.forEach((scene, i) => {
    scene.props = [story.props[i % story.props.length].name];
    scene.location = story.locations[0].name;
    // No generated slot list or numeric references: only creative direction.
    scene.videoPrompt = scene.videoPrompt.replace(/图片\s*\d+（[^）]+）[。，]?/g, "");
  });
  return story;
}

function run(story = fixture(), mutate?: (value: Record<string, unknown>) => void, constraints?: StoryProductionConstraints) {
  const draft = phaseResponses(story).at(-story.firstEpisode.scenes.length - 1);
  const request = vi.fn();
  const runPhase: StoryPhaseRunner = async phase => {
    request(phase);
    const value = structuredClone(draft) as Record<string, unknown>;
    mutate?.(value);
    const normalized = phase.normalizeRaw ? phase.normalizeRaw(value) : value;
    const data = phase.schema.parse(normalized);
    const issues = phase.validate?.(data) ?? [];
    if (issues.length) throw new Error(issues.map(issue => issue.code).join(","));
    return data;
  };
  const result = generateStoryPackageFirstEpisode({
    request: runPhase, locale: "zh", assets: story, context: {},
    targetSeconds: constraints?.targetDurationSeconds ?? 95, constraints,
    style: story.format.artStyle, ratio: story.format.aspectRatio,
  });
  return { result, request };
}

describe("first episode script and local direction", () => {
  it("preserves explicit dramatic scene count, retimes the script and never requests a second copy of the performance", async () => {
    const story = fixture();
    story.firstEpisode.scenes = story.firstEpisode.scenes.slice(0, 2);
    const { result, request } = run(story, undefined, { sceneCount: 2, targetDurationSeconds: 60 });
    expect((await result).scenes.map(s => s.durationSeconds)).toEqual([30, 30]);
    expect(request).toHaveBeenCalledTimes(1);
    const phase = request.mock.calls[0][0];
    expect(phase.task).toContain("恰好 2 个连续戏剧场次");
    const fields = phase.schema.shape.firstEpisode.shape.scenes.element.shape;
    for (const key of ["imagePrompt", "videoPrompt", "imageReferenceSlots", "sceneNumber", "productionDesign"])
      expect(fields).not.toHaveProperty(key);
    await expect(run(story, undefined, { sceneCount: 3 }).result).rejects.toThrow("story_constraint_mismatch");
  });

  it("uses the written opening, camera and dialogue in one request even when redundant design fields conflict", async () => {
    const story = fixture();
    story.characters.push({ ...story.characters[0], name: "老周" });
    story.firstEpisode.scenes[0].dialogue.push({ speaker: "老周", line: "我看看。" });
    const { result, request } = run(story, value => {
      const scene = (value.firstEpisode as { scenes: Array<Record<string, unknown>> }).scenes[0];
      Object.assign(scene, {
        sceneNumber: 99, opening: "阿青站在桌前。然后他举起工具。",
        beats: [{ camera: "中景", action: "阿青举起工具" }, { camera: "近景", action: "老周接过工具" }],
        imageReferenceSlots: [{ number: 99, kind: "prop", name: "不存在" }],
        videoPrompt: "老周说：“这是什么？”", imagePrompt: "另一个瞬间",
        productionDesign: { startState: { body: "已经空手" } },
      });
    });
    const episode = await result;
    const scene = episode.scenes[0];
    expect(request).toHaveBeenCalledTimes(1);
    expect(scene.sceneNumber).toBe(1);
    expect(scene.imagePrompt).toContain("阿青站在桌前");
    expect(scene.imagePrompt).not.toMatch(/举起工具|另一个瞬间|已经空手/);
    expect(scene.shotCues?.beats.map(beat => beat.action)).toEqual(["阿青举起工具", "老周接过工具"]);
    expect(scene.videoPrompt).toContain("第1句【阿青】“这是什么？”\n第2句【老周】“我看看。”");
    expect(scene.videoPrompt.match(/这是什么？/g)).toHaveLength(1);
    expect(scene.imageReferenceSlots).toEqual(buildSceneReferenceSlots(scene));
    expect(scene.dialogue).toEqual(story.firstEpisode.scenes[0].dialogue);
    expect(validateFirstEpisode(episode, "zh", story, 95)).toEqual([]);
  });

  it("retains temporary places, speakers and ordinary items in the script without binding another entity's image", async () => {
    const story = fixture();
    const scene = story.firstEpisode.scenes[0];
    scene.location = "杂货铺门口";
    scene.dialogue = [{ speaker: "摊主", line: "青砖拿走吧。" }];
    scene.props = ["青砖"];
    scene.action = "阿青在杂货铺门口拿起青砖。";
    const { result, request } = run(story);
    const episode = await result;
    expect(request).toHaveBeenCalledTimes(1);
    const first = episode.scenes[0];
    expect(first.location).toBe(scene.location);
    expect(first.action).toBe(scene.action);
    expect(first.dialogue).toEqual(scene.dialogue);
    expect(first.imagePrompt).toContain("杂货铺门口");
    expect(first.videoPrompt).not.toContain("亲戚家屋与门前");
    expect(first.imageReferenceSlots).toEqual([{ number: 1, kind: "character", name: "阿青" }]);
    expect(validateFirstEpisode(episode, "zh", story, 95)).toEqual([]);
    first.imageReferenceSlots.push({ number: 2, kind: "location", name: "不存在" });
    expect(validateFirstEpisode(episode, "zh", story)).toContainEqual(expect.objectContaining({ code: "video_reference_asset_unknown" }));
  });

  it("rejects a line with no speaker rather than erasing or reassigning the line", async () => {
    const story = fixture();
    story.firstEpisode.scenes[0].dialogue.push({ speaker: "", line: "谁把工具拿走了？" });
    await expect(run(story).result).rejects.toThrow();
  });

  it("accepts presentation-only name variants without changing dramatic text", async () => {
    const story = fixture();
    const { result } = run(story, value => {
      const scene = (value.firstEpisode as { scenes: Array<Record<string, unknown>> }).scenes[0];
      scene.characters = [" ‘阿 青’ "];
      scene.props = [" 旧 棉袄 "];
      scene.location = "亲戚家屋 与门前";
      (scene.dialogue as Array<{ speaker: string }>)[0].speaker = "阿 青";
    });
    const episode = await result;
    expect(episode.scenes[0].characters).toEqual(["阿青"]);
    expect(episode.scenes[0].props).toEqual(["旧棉袄"]);
    expect(episode.scenes[0].location).toBe("亲戚家屋与门前");
    expect(episode.scenes[0].dialogue).toEqual(story.firstEpisode.scenes[0].dialogue);
  });

  it("adds a registered speaker once without inventing acting or repeating requests", async () => {
    const story = fixture();
    const speaker = "外门采买管事";
    story.characters.push({ ...story.characters[0], name: speaker });
    const scene = structuredClone(story.firstEpisode.scenes[0]);
    scene.sceneNumber = 7;
    scene.dialogue = [{ speaker: "「外门采买管事」", line: "这是什么？" }, { speaker, line: "还要多久？" }];
    story.firstEpisode.scenes.push(scene);
    const { result, request } = run(story);
    const episode = await result;
    expect(request).toHaveBeenCalledTimes(1);
    const seventh = episode.scenes[6];
    expect(seventh.characters).toEqual(["阿青", speaker]);
    expect(seventh.dialogue).toEqual(scene.dialogue.map(line => ({ ...line, speaker })));
    expect(seventh.productionDesign).toBeUndefined();
    expect(seventh.imageReferenceSlots).toEqual(buildSceneReferenceSlots(seventh));
    expect(seventh.videoPrompt).toContain(`图片 2（角色参考：${speaker}）`);
    expect(episode.scenes[0].characters).toEqual(["阿青"]);
    expect(scene.characters).toEqual(["阿青"]);
    expect(validateFirstEpisode(episode, "zh", story, 95)).toEqual([]);
  });

  it.each(["阿青说：“这是什么？”", "阿青说：“让我看看。这是什么？”", "老周说：“这是什么？”阿青说：“让我看看。”"])("still detects invalid spoken passages in old designs (%s)", speech => {
    const story = makePackage();
    const scene = story.firstEpisode.scenes[0];
    scene.dialogue.push({ speaker: "阿青", line: "让我看看。" });
    scene.videoPrompt = scene.videoPrompt.replace("阿青说：“这是什么？”", speech);
    expect(validateFirstEpisode(story.firstEpisode, "zh", story).some(issue => issue.code.startsWith("dialogue_prompt_"))).toBe(true);
  });

  it("retains strict timing, acting and single-frame validation for previously generated designs", () => {
    const story = makePackage();
    const scene = story.firstEpisode.scenes[0];
    scene.productionDesign!.acting[0].name = "不存在";
    scene.productionDesign!.motionBeats[0].endSecond += 5;
    scene.imagePrompt += "然后举起工具。";
    const issues = validateFirstEpisode(story.firstEpisode, "zh", story);
    expect(issues.filter(issue => issue.code === "production_design_invalid").length).toBeGreaterThan(1);
    expect(issues).toContainEqual(expect.objectContaining({ code: "image_prompt_multiple_moments" }));
  });
});
