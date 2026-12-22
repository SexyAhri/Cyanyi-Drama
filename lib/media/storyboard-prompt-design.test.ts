import { beforeEach, describe, expect, it, vi } from "vitest";

const requestOpenAiText = vi.hoisted(() => vi.fn());
const requestOpenAiStructured = vi.hoisted(() => vi.fn());
const mediaFindMany = vi.hoisted(() => vi.fn());
const storyboardPanelFindFirst = vi.hoisted(() => vi.fn());
const storyboardPanelFindMany = vi.hoisted(() => vi.fn());
const projectFindFirst = vi.hoisted(() => vi.fn());
const channelFindFirst = vi.hoisted(() => vi.fn());
const providerModelFindFirst = vi.hoisted(() => vi.fn());
const characterFindMany = vi.hoisted(() => vi.fn());
const locationFindFirst = vi.hoisted(() => vi.fn());
const propFindMany = vi.hoisted(() => vi.fn());
const configurationFindMany = vi.hoisted(() => vi.fn());

vi.mock("@/lib/llm/openai-structured", () => ({ requestOpenAiText, requestOpenAiStructured }));
vi.mock("@/lib/server/crypto", () => ({
  decryptSecret: () => '["test-key"]',
}));
vi.mock("@/lib/settings/runtime-store", () => ({
  loadUserRuntimeSettings: vi.fn().mockResolvedValue({
    structuredRequestTimeoutSeconds: 600,
    structuredOutputStreaming: true,
    structuredTransportMaxAttempts: 3,
  }),
}));
vi.mock("@/lib/server/prisma", () => ({
  prisma: {
    productionConfiguration: { findMany: configurationFindMany },
    mediaAsset: { findMany: mediaFindMany },
    storyboardPanel: {
      findFirst: storyboardPanelFindFirst,
      findMany: storyboardPanelFindMany,
    },
    project: { findFirst: projectFindFirst },
    channel: { findFirst: channelFindFirst },
    providerModel: { findFirst: providerModelFindFirst },
    novelCharacter: { findMany: characterFindMany },
    novelLocation: { findFirst: locationFindFirst },
    novelProp: { findMany: propFindMany },
  },
}));

import {
  designStoryboardMediaPrompt,
  parseStoryboardMediaPromptDesignText,
  captureStoryboardPromptContext,
} from "./storyboard-prompt-design";
import { withProductionConfiguration } from "@/lib/production-configuration/context";
import { accessibleChannelWhere } from "@/lib/server/channel-access";
import { planVideoSegments } from "./video-segment-plan";
import { lockVideoAudioPerformance } from "./director-prompt-locks";
import { mergeProductionConfigurations, type ProductionConfigurationSnapshot } from "@/lib/production-configuration/contract";

const profile = JSON.stringify({
  version: 1,
  source: "manual",
  updatedAt: "2026-08-30T00:00:00.000Z",
  spec: {
    visualIdentity: "少年武者，额前碎发",
    shapeAndStructure: "清瘦挺拔",
    surfaceAndStyling: "深灰短打",
    colorPalette: "深灰与冷青",
    lightingAndPresentation: "柔和侧光",
    signatureDetails: ["旧布护腕"],
    consistencyRules: ["保持脸型", "保持护腕"],
    negativePrompt: "禁止现代服装",
    inferenceNotes: [],
  },
});

const panel = {
  id: "panel-2",
  storyboardId: "storyboard-1",
  panelIndex: 1,
  sceneNumber: 0,
  shotType: "中景",
  cameraMove: "缓慢推近",
  description: "韩宇接住父亲递来的铁盒，抬眼看向父亲。",
  locationName: "简陋院落",
  charactersJson: '["韩宇","韩子枫"]',
  propsJson: '["铁盒"]',
  imagePrompt: "韩宇接住铁盒",
  videoPrompt: "父亲递盒，韩宇接住",
  firstLastFramePrompt: "从递盒到韩宇抬眼",
  durationSeconds: 6,
  subtitleText: "这是你母亲留下的。",
  speakingCharacter: "韩子枫",
  lipSyncText: "这是你母亲留下的。",
  voiceoverText: null,
  startStateJson: '{"ironBox":"韩子枫手中"}',
  endStateJson: '{"ironBox":"韩宇双手托住"}',
  motionBeatsJson:
    '[{"startSecond":0,"endSecond":3,"action":"韩子枫递出铁盒"},{"startSecond":3,"endSecond":6,"action":"韩宇接住并抬眼"}]',
  worldContextJson: '{"setting":"古代东方修炼世界"}',
  vfxCuesJson: '[{"time":4,"effect":"铁盒边缘冷光"}]',
  sfxCuesJson: '[{"time":3,"sound":"衣袖摩擦与铁盒轻响"}]',
  actingNotesJson:
    '{"韩宇":{"emotion":"惊疑","action":"双手接盒","expression":"眉心微收"}}',
  photographyRules: "保持父子视线轴线",
  sourceEvidenceJson: '["韩子枫将一枚精致铁盒交给韩宇。"]',
  imageAssetId: "image-2",
  linkedToNextPanel: true,
};

beforeEach(() => {
  vi.clearAllMocks();
    configurationFindMany.mockResolvedValue([]);
  storyboardPanelFindFirst.mockResolvedValue(panel);
  storyboardPanelFindMany.mockResolvedValue([
    {
      id: "panel-1",
      panelIndex: 0,
      shotType: "全景",
      cameraMove: "稳定",
      description: "父子坐在院中。",
      locationName: "简陋院落",
      charactersJson: '["韩宇","韩子枫"]',
      propsJson: '["铁盒"]',
      startStateJson: '{}',
      endStateJson: '{"ironBox":"韩子枫手中"}',
      imageAssetId: "image-1",
    },
    {
      id: "panel-3",
      panelIndex: 2,
      shotType: "特写",
      cameraMove: "稳定",
      description: "韩宇看清铁盒纹样。",
      locationName: "简陋院落",
      charactersJson: '["韩宇"]',
      propsJson: '["铁盒"]',
      startStateJson: '{"ironBox":"韩宇双手托住"}',
      endStateJson: '{"ironBox":"韩宇手中"}',
      imageAssetId: "image-3",
    },
  ]);
  projectFindFirst.mockResolvedValue({ config: { artStyle: "chinese-comic" } });
  channelFindFirst.mockResolvedValue({
    baseUrl: "https://provider.test/v1",
    protocol: "openai-compatible",
    encryptedApiKeys: "encrypted",
  });
  providerModelFindFirst.mockResolvedValue({
    capabilitiesJson: JSON.stringify({ supportsStructuredOutputs: true }),
  });
  mediaFindMany.mockImplementation(async ({ where }) => where.id.in.map((id: string) => ({ id, kind: "image", url: `data:image/png;base64,${id}`, storageKey: null })));
  characterFindMany.mockResolvedValue([
    { name: "韩宇", visualProfileJson: profile },
    { name: "韩子枫", visualProfileJson: profile },
  ]);
  locationFindFirst.mockResolvedValue({
    name: "简陋院落",
    visualProfileJson: profile,
  });
  propFindMany.mockResolvedValue([{ name: "铁盒", visualProfileJson: profile }]);
  const outputText = JSON.stringify({
      prompt: "中景静态关键帧，韩宇双手刚接住铁盒，抬眼看向父亲。",
      designNotes: ["锁定递接动作的接触瞬间"],
      continuitySafeguards: ["铁盒从父亲手中交到韩宇双手"],
  });
  requestOpenAiText.mockResolvedValue({
    text: outputText,
    outputText,
    trace: { promptId: "storyboard_media_prompt_design" },
  });
  const data = { ...JSON.parse(outputText), prompt: "0–3秒　中景，韩子枫递出铁盒。\n3–6秒　中景，韩宇双手接住铁盒，抬眼看向父亲。", spatialAudit: {
    observations: ["父子之间铁盒可见，院落背景"], allowedMotion: ["沿递盒方向接住，缓慢推近"],
    forbiddenAdditions: ["不凭空增加人物"], conflicts: [], timeBudget: "6 秒内完成递接和抬眼",
  } };
  requestOpenAiStructured.mockImplementation(async ({ schema }) => ({ data: schema.parse(data), outputText: JSON.stringify(data), trace: { promptId: "storyboard_media_prompt_design" } }));
});

describe("storyboard media prompt design", () => {
  it("designs an image keyframe from adjacent shots and confirmed asset profiles", async () => {
    const result = await designStoryboardMediaPrompt({
      userId: "user-1",
      projectId: "project-1",
      episodeId: "episode-1",
      panelId: "panel-2",
      channelId: "channel-1",
      model: "analysis-model",
      kind: "image",
      currentPrompt: "保留双手递接关系",
      locale: "zh",
    });

    const request = requestOpenAiText.mock.calls[0][0];
    expect(request.prompt.text).toContain("媒体类型：图片");
    expect(request.prompt.text).toContain("父子坐在院中");
    expect(request.prompt.text).toContain("韩宇看清铁盒纹样");
    expect(request.prompt.text).toContain("视觉身份：少年武者");
    expect(request.prompt.text).toContain("保留双手递接关系");
    expect(result.design.prompt).toContain("静态关键帧");
  });

  it("designs video with interaction, performance, effects, sound, and boundary states", async () => {
    await designStoryboardMediaPrompt({
      userId: "user-1",
      projectId: "project-1",
      episodeId: "episode-1",
      panelId: "panel-2",
      channelId: "channel-1",
      model: "analysis-model",
      kind: "video",
      mode: "first-last",
      locale: "zh",
    });

    const request = requestOpenAiStructured.mock.calls[0][0];
    const text = request.prompt.text;
    expect(request.imageUrls).toEqual(["data:image/png;base64,image-2", "data:image/png;base64,image-3"]);
    expect(request.requireVisionModel).toBe(true);
    expect(mediaFindMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ task: { userId: "user-1", projectId: "project-1" }, kind: { in: ["image"] } }) }));
    expect(text).toContain("生成模式：首尾帧");
    expect(text).toContain("韩子枫递出铁盒");
    expect(text).toContain("双手接盒");
    expect(text).toContain("铁盒边缘冷光");
    expect(text).toContain("衣袖摩擦与铁盒轻响");
    expect(text).toContain('"ironBox": "韩宇双手托住"');
    expect(text).toContain("已确认台词由平台逐字加入");
    expect(text).toContain("一条连续运动路径");
    expect(text).toContain("精确时间轴");
    expect(text).not.toContain("不按秒分段");
    expect(text).not.toContain("安排子镜头");
  });

  const videoInput = { userId: "user-1", projectId: "project-1", episodeId: "episode-1", panelId: "panel-2", channelId: "channel-1", model: "analysis-model", kind: "video" as const };

  const automatic = { style: "auto", operation: "redesign" } as const;
  const target = { channelId: "target-video", model: "veo-3.1-generate-001", resolution: "1080p" };
  const videoBinding = { modelType: "video", capabilitiesJson: "{}", channel: { protocol: "vertex-veo" } };
  function noFrame() {
    storyboardPanelFindFirst.mockResolvedValue({ ...panel, imageAssetId: null });
  }
  function reply(prompt: string) {
    const text = JSON.stringify({ prompt, designNotes: [], continuitySafeguards: [] });
    requestOpenAiText.mockResolvedValueOnce({ text, outputText: text, trace: {} });
  }

  it("edits only the selected keyframe fragment and keeps repeated words, whitespace and emoji intact", async () => {
    const currentPrompt = "  手部特写，🌧冷光\r\n铁盒映出冷光。  ";
    const start = currentPrompt.lastIndexOf("冷光");
    const videoOptions = {
      ...automatic, operation: "refine" as const, selection: { start, end: start + 2 }, instruction: "强调金属纹样",
    };
    reply("一道银色暗纹");
    const { design } = await designStoryboardMediaPrompt({ ...videoInput, kind: "image", currentPrompt, videoOptions });
    expect(design.prompt).toBe("  手部特写，🌧冷光\r\n铁盒映出一道银色暗纹。  ");
    const contract = requestOpenAiText.mock.calls[0][0].prompt.platformContract;
    expect(contract).toContain("单幅首帧");
    expect(contract).toContain("选区原文 \"冷光\"");
    expect(contract).toContain("强调金属纹样");
    expect(contract).not.toContain("精确时间轴");
    expect(requestOpenAiStructured).not.toHaveBeenCalled();
  });

  it("rejects timed keyframes, unchanged selections and failed shortening", async () => {
    const currentPrompt = "韩宇指尖紧贴铁盒边缘。";
    const input = { ...videoInput, kind: "image" as const, currentPrompt };
    reply("0–3秒　手部特写，指尖抵在盒盖上。");
    await expect(designStoryboardMediaPrompt({ ...input, videoOptions: automatic })).rejects.toThrow("时间码");
    reply("韩宇");
    await expect(designStoryboardMediaPrompt({
      ...input, videoOptions: { ...automatic, operation: "refine", selection: { start: 0, end: 2 } },
    })).rejects.toThrow("选区内容没有变化");
    const shorten = { ...input, videoOptions: { ...automatic, operation: "shorten" as const } };
    reply(currentPrompt);
    await expect(designStoryboardMediaPrompt(shorten)).rejects.toThrow("缩短");
    reply("韩宇指尖抵盒边。");
    expect((await designStoryboardMediaPrompt(shorten)).design.prompt).toBe("韩宇指尖抵盒边。");
  });

  it("uses timed beats for an unframed multi-action shot, with the project, cast and camera contract", async () => {
    noFrame();
    const prompt = "国漫，院落。\n0–3秒　中景，韩子枫递出铁盒。\n3–6秒　缓慢推近，韩宇接住并抬眼。";
    reply(prompt);
    const output = await designStoryboardMediaPrompt({ ...videoInput, videoOptions: automatic });
    expect(output.design.prompt).toBe("国漫影视动画，简陋院落\n0–3秒　中景，韩子枫递出铁盒。\n3–6秒　中景，缓慢推近，韩宇接住并抬眼。");
    const request = requestOpenAiText.mock.calls[0][0];
    expect(request.prompt.text).toContain("文生视频");
    expect(request.prompt.text).toContain("精确时间轴");
    expect(request.prompt.text).toContain("优先沿用已有节拍 0–3秒、3–6秒");
    expect(request.prompt.text).toContain("保持父子视线轴线");
    expect(request.prompt.text).toContain("视觉身份：少年武者");
    expect(request.prompt.text).toContain("多人同框");
    expect(request.prompt.text).toContain("先从正侧面交代表情");
    expect(request.prompt.text).toContain("分别写屏内与现场的动作");
    expect(request.prompt.text).toContain('对白顺序 [{"speaker":"韩子枫"}]');
    expect(request.prompt.text).not.toContain("不按秒分段");
    expect(request.prompt.platformContract).toContain("覆盖至 6 秒");
  });

  it("puts compressed timeline actions on separate lines without changing their timing", async () => {
    noFrame();
    reply("渡口。0–3秒，韩子枫递出铁盒。3–6秒　韩宇接住。");
    const { design } = await designStoryboardMediaPrompt({ ...videoInput, videoOptions: automatic });
    expect(design.prompt).toBe("国漫影视动画，简陋院落\n0–3秒　中景，韩子枫递出铁盒。\n3–6秒　中景，韩宇接住。");
    storyboardPanelFindFirst.mockResolvedValue({ ...panel, imageAssetId: null, shotType: "Medium shot", locationName: "Courtyard" });
    reply("Pier. [0-2.5s]: Han passes the box. [2.5-6s]: Yu takes it.");
    const en = await designStoryboardMediaPrompt({ ...videoInput, locale: "en", videoOptions: automatic });
    expect(en.design.prompt).toBe("Chinese animation, Courtyard\n0–2.5s Medium shot, Han passes the box.\n2.5–6s Medium shot, Yu takes it.");
  });

  it.each(["post", "silent"] as const)("uses the selected sound policy for speaking cues in %s mode", async mode => {
    const snapshot: ProductionConfigurationSnapshot = {
      ...mergeProductionConfigurations([{ sound: { mode, speechLines: [
        { delivery: "dialogue", speaker: "韩宇", content: "我记下了。", startSeconds: 3, endSeconds: 5 },
        { delivery: "inner_monologue", speaker: "韩子枫", content: "孩子长大了。" },
      ] } }]), format: "production-configuration-v1", sources: [],
    };
    await withProductionConfiguration("user-1", snapshot, () =>
      designStoryboardMediaPrompt({ ...videoInput, videoOptions: automatic }));
    const contract = requestOpenAiStructured.mock.calls[0][0].prompt.platformContract;
    expect(contract).toContain(mode === "post"
      ? '对白顺序 [{"speaker":"韩宇","startSeconds":3,"endSeconds":5}]'
      : "本镜不安排开口对白");
    expect(contract).not.toContain('"speaker":"韩子枫"');
  });

  it("uses only text for a video route that cannot receive the adopted image", async () => {
    providerModelFindFirst.mockResolvedValueOnce({
      channel: { protocol: "openai-compatible" }, modelType: "video",
      capabilitiesJson: JSON.stringify({ maxReferenceImages: 0, maxDurationSeconds: 10 }),
    });
    const input = { ...videoInput, videoOptions: { ...automatic, target: { model: "text-video", channelId: "video" } } };
    const capturedContext = await captureStoryboardPromptContext(input);
    reply("0–3秒　韩子枫递出铁盒。\n3–6秒　韩宇接住并抬眼。");
    const output = await designStoryboardMediaPrompt({ ...input, capturedContext });
    expect(requestOpenAiText.mock.calls[0][0].prompt.text).toContain("文生视频");
    expect(output.design.spatialAudit).toBeUndefined();
    await expect(designStoryboardMediaPrompt({ ...input, capturedContext, mode: "first-last" })).rejects.toThrow("无法使用首尾帧");
    expect(requestOpenAiStructured).not.toHaveBeenCalled();
  });

  it("uses time rows on one continuous path between adopted frames", async () => {
    const { design } = await designStoryboardMediaPrompt({ ...videoInput, mode: "first-last", videoOptions: automatic });
    const request = requestOpenAiStructured.mock.calls[0][0];
    expect(request.prompt.platformContract).toContain("分行只表示节拍");
    expect(design.prompt.split("\n")).toHaveLength(3);
    expect(request.imageUrls).toHaveLength(2);
  });

  const insert = {
    ...panel, imageAssetId: null, durationSeconds: 3, shotType: "手部特写", lipSyncText: null, speakingCharacter: null, subtitleText: null,
    motionBeatsJson: JSON.stringify([{ startSecond: 0, endSecond: 3, action: "韩宇指尖扣住盒盖。" }]),
  };
  it("gives even a single untimed insert one complete row and the frozen project heading", async () => {
    storyboardPanelFindFirst.mockResolvedValue(insert);
    const capturedContext = await captureStoryboardPromptContext(videoInput);
    projectFindFirst.mockResolvedValue({ config: { artStyle: "edited" } });
    reply("韩宇指尖扣住盒盖。");
    const { design } = await designStoryboardMediaPrompt({ ...videoInput, capturedContext, videoOptions: automatic });
    expect(design.prompt).toBe("国漫影视动画，简陋院落\n0–3秒　手部特写，韩宇指尖扣住盒盖。");
    const contract = requestOpenAiText.mock.calls[0][0].prompt.platformContract;
    expect(contract).toContain("最多 1 行动作");
    expect(contract).toContain("短特写只写取景内");
    reply("0–2秒　韩宇指尖扣住盒盖。");
    await expect(designStoryboardMediaPrompt({ ...videoInput, capturedContext, videoOptions: automatic })).rejects.toThrow("覆盖至 3 秒");
  });

  it.each([undefined, automatic])("keeps a short reference shot timed without historical beats (%j)", async videoOptions => {
    storyboardPanelFindFirst.mockResolvedValue({ ...insert, imageAssetId: "image-2", motionBeatsJson: null });
    requestOpenAiStructured.mockImplementationOnce(async ({ schema }) => {
      const data = schema.parse({
        prompt: "0–3秒　国漫影视动画，简陋院落，手部特写，韩宇指尖扣住盒盖。",
        designNotes: [], continuitySafeguards: [],
        spatialAudit: { observations: ["盒盖可见"], allowedMotion: ["扣住盒盖"], forbiddenAdditions: [], conflicts: [], timeBudget: "3秒" },
      });
      return { data, outputText: JSON.stringify(data), trace: {} };
    });
    const { design } = await designStoryboardMediaPrompt({ ...videoInput, videoOptions });
    expect(design.prompt).toBe("国漫影视动画，简陋院落\n0–3秒　手部特写，韩宇指尖扣住盒盖。");
    expect(design.spatialAudit?.referenceAssetIds).toEqual(["image-2"]);
    expect(requestOpenAiStructured.mock.calls[0][0].prompt.platformContract).toContain("最多 1 行动作");
  });

  it("does not add framing twice when the model joins a shot type and a movement", async () => {
    storyboardPanelFindFirst.mockResolvedValue({ ...panel, imageAssetId: null, shotType: "中景 · 固定" });
    reply("0–3秒　中景固定，韩子枫递出铁盒。\n3–6秒　手部特写，固定。韩宇双手接稳。");
    const { design } = await designStoryboardMediaPrompt(videoInput);
    expect(design.prompt).toBe("国漫影视动画，简陋院落\n0–3秒　中景 · 固定，韩子枫递出铁盒。\n3–6秒　手部特写 · 固定，韩宇双手接稳。");
  });

  it("uses each matching beat's own camera when a package has no shot type", async () => {
    storyboardPanelFindFirst.mockResolvedValue({ ...panel, imageAssetId: null, shotType: null, motionBeatsJson: JSON.stringify([
      { startSecond: 0, endSecond: 3, action: "韩子枫递盒", camera: "中景，固定" },
      { startSecond: 3, endSecond: 6, action: "韩宇接住", camera: "手部特写" },
    ]) });
    reply("0–3秒　韩子枫递出铁盒。\n3–6秒　韩宇双手接稳。");
    const { design } = await designStoryboardMediaPrompt(videoInput);
    expect(design.prompt).toBe("国漫影视动画，简陋院落\n0–3秒　中景 · 固定，韩子枫递出铁盒。\n3–6秒　手部特写，韩宇双手接稳。");
  });

  it("keeps the model's timing for a longer legacy shot without beat metadata", async () => {
    storyboardPanelFindFirst.mockResolvedValue({ ...panel, imageAssetId: null, motionBeatsJson: "[]", durationSeconds: 9 });
    reply("0–4秒　中景，韩子枫递出铁盒。4–9秒　近景，韩宇接住并抬眼。");
    const { design } = await designStoryboardMediaPrompt(videoInput);
    expect(design.prompt).toBe("国漫影视动画，简陋院落\n0–4秒　中景，韩子枫递出铁盒。\n4–9秒　近景，韩宇接住并抬眼。");
    const contract = requestOpenAiText.mock.calls[0][0].prompt.platformContract;
    expect(contract).toContain("2–4 行");
    expect(contract).not.toContain("优先沿用已有节拍");
  });

  it("reuses the exact beat for an overlong insert without truncating it or issuing another request", async () => {
    storyboardPanelFindFirst.mockResolvedValue(insert);
    reply("0–3秒　" + "冷光反复掠过铁盒边缘。".repeat(10) + "韩宇指尖扣住盒盖。");
    const { design } = await designStoryboardMediaPrompt({ ...videoInput, videoOptions: automatic });
    expect(design.prompt).toBe("国漫影视动画，简陋院落\n0–3秒　手部特写，韩宇指尖扣住盒盖。");
    expect(design.designNotes[0]).toContain("原分镜动作");
    expect(requestOpenAiText).toHaveBeenCalledOnce();
  });

  it("freezes authorized video constraints at the chosen resolution without exposing channel credentials", async () => {
    noFrame();
    const input = { ...videoInput, videoOptions: { ...automatic, target } };
    providerModelFindFirst.mockResolvedValueOnce(videoBinding);
    const capturedContext = await captureStoryboardPromptContext(input);
    expect(providerModelFindFirst.mock.calls[0][0].where).toMatchObject({
      selected: true, modelId: target.model, channel: { is: accessibleChannelWhere("user-1", target.channelId) },
      OR: [{ catalogModelId: null }, { catalogModel: { enabled: true } }],
    });
    expect(capturedContext.videoTarget?.durations).toEqual([8]);
    expect(JSON.stringify(capturedContext.videoTarget)).not.toContain(target.channelId);
    reply("0–4秒　韩子枫递出铁盒。\n4–8秒　韩宇接住并抬眼。");
    await designStoryboardMediaPrompt({ ...input, capturedContext });
    expect(providerModelFindFirst).toHaveBeenCalledTimes(2); // One video lookup and one design model lookup.
    const request = requestOpenAiText.mock.calls[0][0];
    expect(request.model).toBe(videoInput.model);
    expect(request.prompt.text).toContain("目标时长 8 秒");
    expect(request.prompt.text).not.toContain("优先沿用已有节拍 0–3秒、3–6秒");
    expect(request.prompt.text).not.toContain(target.channelId);
    expect(request.prompt.text).not.toContain("test-key");
  });

  it("supports multi-capability targets and aligns timed actions to the actual request split", async () => {
    storyboardPanelFindFirst.mockResolvedValue({ ...panel, durationSeconds: 9, imageAssetId: null });
    providerModelFindFirst.mockResolvedValueOnce({
      channel: { protocol: "openai-compatible" }, modelType: "image",
      capabilitiesJson: JSON.stringify({ modalities: ["image", "video"], maxDurationSeconds: 5 }),
    });
    const input = { ...videoInput, videoOptions: { ...automatic, target: { ...target, model: "mixed" } } };
    const capturedContext = await captureStoryboardPromptContext(input);
    expect(capturedContext.videoTarget?.durations).toEqual([5, 4]);
    reply("0–3秒　韩子枫递盒。\n3–9秒　韩宇接住铁盒。");
    await expect(designStoryboardMediaPrompt({ ...input, capturedContext })).rejects.toThrow("对齐视频分段");
    reply("0–5秒　韩子枫递盒。\n5–9秒　韩宇接住铁盒。");
    const { design } = await designStoryboardMediaPrompt({ ...input, capturedContext });
    const clips = planVideoSegments({ prompt: design.prompt, durationSeconds: 9, maxDurationSeconds: 5 });
    expect(clips.map(clip => clip.action)).toEqual(["中景，韩子枫递盒。", "中景，韩宇接住铁盒。"]);
  });

  it("rejects inaccessible, wrong-modality and invalid duration targets before calling a text model", async () => {
    const input = { ...videoInput, videoOptions: { ...automatic, target: { ...target, durationSeconds: 6 } } };
    providerModelFindFirst.mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ modelType: "llm", capabilitiesJson: "{}", channel: { protocol: "openai-compatible" } })
      .mockResolvedValueOnce(videoBinding);
    await expect(designStoryboardMediaPrompt(input)).rejects.toThrow("不可用");
    await expect(designStoryboardMediaPrompt(input)).rejects.toThrow("没有视频能力");
    await expect(designStoryboardMediaPrompt(input)).rejects.toThrow("不支持所选时长");
    expect(requestOpenAiStructured).not.toHaveBeenCalled();
    expect(requestOpenAiText).not.toHaveBeenCalled();
  });

  it.each([
    "韩宇抬眼。", "1–6秒　韩宇抬眼。", "0–2秒　韩宇抬眼。\n3–6秒　父亲递盒。",
    "0–4秒　韩宇抬眼。\n3–6秒　父亲递盒。", "0–5秒　父亲递盒。", "0–3秒\n3–6秒　韩宇接住。",
  ])("rejects missing, empty, overlapping or incomplete time slots in %s", async bad => {
    noFrame();
    reply(bad);
    await expect(designStoryboardMediaPrompt({ ...videoInput, videoOptions: { ...automatic, style: "timeline" } }))
      .rejects.toThrow("时间轴");
  });

  it("rejects time labels in narrative mode and enforces actual shortening", async () => {
    noFrame();
    const input = { ...videoInput, currentPrompt: "父亲慢慢地将铁盒递给韩宇。", videoOptions: { ...automatic, style: "narrative" as const } };
    reply("0–6秒　父亲递出铁盒。");
    await expect(designStoryboardMediaPrompt(input)).rejects.toThrow("时间码");
    reply("韩子枫递出铁盒，韩宇双手接住。");
    expect((await designStoryboardMediaPrompt(input)).design.prompt).toBe("韩子枫递出铁盒，韩宇双手接住。");
    const shorten = { ...input, videoOptions: { ...automatic, operation: "shorten" as const } };
    reply(input.currentPrompt);
    await expect(designStoryboardMediaPrompt(shorten)).rejects.toThrow("缩短");
    reply("父亲递盒给韩宇。");
    expect((await designStoryboardMediaPrompt(shorten)).design.prompt).toBe("父亲递盒给韩宇。");
    reply("0–3秒　父亲递盒。\n3–6秒　韩宇接住。");
    const timed = await designStoryboardMediaPrompt({ ...shorten, currentPrompt: "0–3秒　父亲缓缓递出铁盒。\n3–6秒　韩宇双手接住铁盒。" });
    expect(timed.design.prompt).toBe("0–3秒　父亲递盒。\n3–6秒　韩宇接住。");
  });

  it("edits only the selected occurrence while preserving surrounding time labels, emoji and whitespace", async () => {
    noFrame();
    const currentPrompt = "  📷 院中\n0–3秒  交接铁盒。\n3–6秒  交接铁盒。  ";
    const start = currentPrompt.lastIndexOf("交接铁盒");
    const videoOptions = {
      ...automatic, operation: "refine" as const, selection: { start, end: start + 4 }, instruction: "补充动作主体",
    };
    reply("韩宇双手接过铁盒");
    const output = await designStoryboardMediaPrompt({ ...videoInput, currentPrompt, videoOptions });
    expect(output.design.prompt).toBe("  📷 院中\n0–3秒  交接铁盒。\n3–6秒  韩宇双手接过铁盒。  ");
    expect(requestOpenAiText.mock.calls[0][0].prompt.platformContract).toContain("补充动作主体");
    reply("2–6秒　韩宇双手接过铁盒");
    await expect(designStoryboardMediaPrompt({ ...videoInput, currentPrompt, videoOptions })).rejects.toThrow("时间标记");
    const seconds = currentPrompt.indexOf("3–6秒");
    reply("4");
    await expect(designStoryboardMediaPrompt({
      ...videoInput, currentPrompt, videoOptions: { ...videoOptions, selection: { start: seconds, end: seconds + 1 } },
    })).rejects.toThrow("时间标记");
  });

  it("freezes ordered voice lines and rejects reversed or missing dialogue before saving a design", async () => {
    const voiceLines = [{ id: "line-1", lineIndex: 0, speaker: "韩宇", content: "这是母亲的？", delivery: "dialogue" }, { id: "line-2", lineIndex: 1, speaker: "韩子枫", content: "替她收好。", delivery: "dialogue" }];
    storyboardPanelFindFirst.mockResolvedValue({ ...panel, voiceLines });
    const capturedContext = await captureStoryboardPromptContext(videoInput);
    expect(capturedContext.panel.voiceLines).toEqual(voiceLines);
    expect(storyboardPanelFindFirst.mock.calls[0][0].select.voiceLines.orderBy).toEqual({ lineIndex: "asc" });
    storyboardPanelFindFirst.mockResolvedValue({ ...panel, voiceLines: voiceLines.slice().reverse() });
    const configuration: ProductionConfigurationSnapshot = { ...mergeProductionConfigurations([{ sound: { mode: "native", dialogue: true } }]), format: "production-configuration-v1", sources: [] };
    const run = () => withProductionConfiguration("user-1", configuration, () => designStoryboardMediaPrompt({ ...videoInput, capturedContext }));
    const visual = await run();
    expect(visual.design.prompt).not.toContain("【声音与台词】");
    const compiled = lockVideoAudioPerformance(visual.design.prompt, { voiceLines: capturedContext.panel.voiceLines });
    expect(compiled.indexOf("这是母亲的？")).toBeGreaterThan(0);
    expect(compiled.indexOf("替她收好。")).toBeGreaterThan(compiled.indexOf("这是母亲的？"));
    expect(requestOpenAiStructured).toHaveBeenCalledOnce();
    for (const prompt of ["0–6秒　韩子枫：替她收好。 韩宇：这是母亲的？", "0–6秒　韩宇：这是母亲的？"]) {
      requestOpenAiStructured.mockImplementationOnce(async ({ schema }) => ({ data: schema.parse({ prompt, designNotes: [], continuitySafeguards: [], spatialAudit: { observations: ["人物与铁盒可见"], allowedMotion: ["沿轴线递接"], forbiddenAdditions: [], conflicts: [], timeBudget: "6秒" } }), trace: {}, outputText: prompt }));
      await expect(run()).rejects.toThrow("顺序、内容或说话人不一致");
    }
    const prompt = "0–6秒　韩宇：这是母亲的？ 韩子枫：替她收好。";
    requestOpenAiStructured.mockImplementationOnce(async ({ schema }) => ({ data: schema.parse({ prompt, designNotes: [], continuitySafeguards: [], spatialAudit: { observations: ["人物与铁盒可见"], allowedMotion: ["沿轴线递接"], forbiddenAdditions: [], conflicts: [], timeBudget: "6秒" } }), trace: {}, outputText: prompt }));
    const result = await run();
    expect(result.design.prompt.match(/这是母亲的？/gu)).toHaveLength(1);
    expect(result.design.prompt.match(/替她收好。/gu)).toHaveLength(1);
    const submitted = lockVideoAudioPerformance(result.design.prompt, { voiceLines });
    expect(submitted.match(/这是母亲的？/gu)).toHaveLength(1);
    expect(submitted.match(/替她收好。/gu)).toHaveLength(1);
    expect(submitted).not.toContain("[第1句]");
    expect(requestOpenAiStructured.mock.calls.at(-1)?.[0].prompt.text).toContain('"id": "line-1"');
  });

  it("uses frozen facts and adopted images after a shot is edited", async () => {
    const capturedContext = await captureStoryboardPromptContext(videoInput);
    storyboardPanelFindFirst.mockResolvedValue({ ...panel, description: "edited description", imageAssetId: "replacement" });
    const result = await designStoryboardMediaPrompt({ ...videoInput, capturedContext });
    const request = requestOpenAiStructured.mock.calls[0][0];
    expect(request.imageUrls).toEqual(["data:image/png;base64,image-2"]);
    expect(request.prompt.text).not.toContain("edited description");
    expect(result.design.spatialAudit?.referenceAssetIds).toEqual(["image-2"]);
    expect(result.design.prompt).not.toContain("这是你母亲留下的。");
    expect(lockVideoAudioPerformance(result.design.prompt, capturedContext.panel)).toContain("这是你母亲留下的。");
  });

  it("keeps manual shot direction but excludes a previous submission's sound block during redesign", async () => {
    const currentPrompt = lockVideoAudioPerformance("镜头贴近铁盒，停在封口处。", { lipSyncText: "已经替换的旧台词" });
    const result = await designStoryboardMediaPrompt({ ...videoInput, currentPrompt });
    const text = requestOpenAiStructured.mock.calls[0][0].prompt.text;
    expect(text).toContain("镜头贴近铁盒，停在封口处。");
    expect(text).not.toContain("已经替换的旧台词");
    expect(result.design.prompt).not.toMatch(/【声音与台词】|不生成字幕|时间码/u);
  });

  it("rejects foreign/deleted images and revoked shot access before model requests", async () => {
    mediaFindMany.mockResolvedValue([]);
    await expect(designStoryboardMediaPrompt(videoInput)).rejects.toThrow("不属于当前项目");
    expect(requestOpenAiStructured).not.toHaveBeenCalled();
    const capturedContext = await captureStoryboardPromptContext(videoInput);
    storyboardPanelFindFirst.mockResolvedValue(null);
    await expect(designStoryboardMediaPrompt({ ...videoInput, capturedContext })).rejects.toThrow("分镜格不存在");
  });

  it("rejects missing tail frames instead of silently downgrading first-last mode", async () => {
    storyboardPanelFindMany.mockResolvedValue([]);
    await expect(designStoryboardMediaPrompt({ ...videoInput, mode: "first-last" })).rejects.toThrow("首尾帧设计需要");
    expect(requestOpenAiStructured).not.toHaveBeenCalled();
  });

  it("does not claim a visual audit when no keyframe is adopted", async () => {
    storyboardPanelFindFirst.mockResolvedValue({ ...panel, imageAssetId: null });
    reply("0–3秒　韩子枫递盒。\n3–6秒　韩宇接住。");
    const result = await designStoryboardMediaPrompt(videoInput);
    expect(requestOpenAiText).toHaveBeenCalledOnce();
    expect(requestOpenAiStructured).not.toHaveBeenCalled();
    expect(result.design.spatialAudit).toBeUndefined();
  });

  it("keeps a freeform model response as an editable prompt", () => {
    expect(
      parseStoryboardMediaPromptDesignText(
        "中景，韩宇双手接住铁盒，抬眼看向父亲。保持父子视线轴线。",
      ),
    ).toEqual({
      prompt: "中景，韩宇双手接住铁盒，抬眼看向父亲。保持父子视线轴线。",
      designNotes: [],
      continuitySafeguards: [],
    });
  });
});
