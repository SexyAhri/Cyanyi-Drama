import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  channelFindFirst: vi.fn(),
  enqueueTask: vi.fn(),
  projectConfigFindUnique: vi.fn(),
  providerModelCount: vi.fn(),
  providerModelFindFirst: vi.fn(),
  mediaTaskCount: vi.fn(),
  storyboardPanelUpdate: vi.fn(),
  storyboardPanelFindFirst: vi.fn(),
  storyboardVideoSegmentDeleteMany: vi.fn(),
  storyboardVideoSegmentUpsert: vi.fn(),
  taskCreate: vi.fn(),
  transaction: vi.fn(),
  configurationFindMany: vi.fn(),
  characterFindMany: vi.fn(),
  voicePresetFindMany: vi.fn(),
}));

vi.mock("@/lib/server/prisma", () => ({
  prisma: {
    project: { count: vi.fn().mockResolvedValue(1) },
    episode: { count: vi.fn().mockResolvedValue(1) },
    channel: { findFirst: mocks.channelFindFirst },
    productionConfiguration: { findMany: mocks.configurationFindMany },
    novelCharacter: { findMany: mocks.characterFindMany },
    voicePreset: { findMany: mocks.voicePresetFindMany },
    projectConfig: { findUnique: mocks.projectConfigFindUnique },
    providerModel: {
      count: mocks.providerModelCount,
      findFirst: mocks.providerModelFindFirst,
    },
    mediaTask: { count: mocks.mediaTaskCount },
    storyboardPanel: {
      count: vi.fn().mockResolvedValue(1),
      findFirst: mocks.storyboardPanelFindFirst,
      update: mocks.storyboardPanelUpdate,
    },
    storyboardVideoSegment: {
      deleteMany: mocks.storyboardVideoSegmentDeleteMany,
      upsert: mocks.storyboardVideoSegmentUpsert,
    },
    $transaction: mocks.transaction,
  },
}));

vi.mock("@/lib/media/task-store", () => ({
  createDatabaseMediaTaskStore: () => ({ create: mocks.taskCreate }),
}));

vi.mock("@/lib/media/task-submit", () => ({
  enqueuePersistedMediaTask: mocks.enqueueTask,
}));

vi.mock("@/lib/assets/story-world", () => ({
  loadProjectAssetStoryWorldContext: vi.fn().mockResolvedValue({
    lock: { setting: "premodern", evidence: ["王朝"] },
    groundingText: "王朝古镇",
  }),
}));

import {
  createStoryboardPanelImageTask,
  createStoryboardPanelVideoTask,
  previewStoryboardPanelPrompt,
} from "./project-asset-tasks";
import { sanitizeMediaProviderRequest } from "./provider-prompt-safety";

describe("storyboard prompt preview", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.configurationFindMany.mockResolvedValue([]);
    mocks.channelFindFirst.mockResolvedValue({
      id: "channel-1",
      protocol: "openai-compatible",
      providerKey: "openai",
    });
    mocks.providerModelFindFirst.mockResolvedValue({ capabilitiesJson: "{}" });
    mocks.providerModelCount.mockResolvedValue(1);
    mocks.mediaTaskCount.mockResolvedValue(0);
    mocks.storyboardPanelUpdate.mockResolvedValue({});
    mocks.storyboardVideoSegmentDeleteMany.mockResolvedValue({ count: 0 });
    mocks.storyboardVideoSegmentUpsert.mockResolvedValue({});
    mocks.transaction.mockImplementation(async (operations) =>
      Promise.all(operations),
    );
    mocks.enqueueTask.mockImplementation(async (_userId, task) => ({
      ...task,
      status: "queued",
    }));
    mocks.projectConfigFindUnique.mockResolvedValue({ artStyle: "chinese-ink" });
    mocks.storyboardPanelFindFirst.mockResolvedValue(panel());
  });

  it("shows project style and provider safety rewrites before image submission", async () => {
    const preview = await previewStoryboardPanelPrompt({
      userId: "user-1",
      projectId: "project-1",
      episodeId: "episode-1",
      panelId: "panel-1",
      kind: "image",
    });

    expect(preview.compiledPrompt).toContain(
      "中国水墨动画风格，",
    );
    expect(preview.compiledPrompt).toContain("前现代风貌");
    expect(preview.compiledPrompt).not.toMatch(/无额外规则|未指定|body=|起始画面|锚点/u);
    expect(preview.compiledPrompt).toContain("林玄站立");
    expect(preview.compiledPrompt).not.toContain("林玄后退后站稳");
    expect(preview.compiledPrompt).not.toContain("后退一步");
    expect(preview.compiledPrompt).toContain("嘴角溢出鲜血");
    expect(preview.finalPrompt).toContain("嘴角留有少量红色水迹");
    expect(preview.safetyRewrites).toEqual([
      expect.objectContaining({ category: "visible_blood" }),
    ]);
  });

  it("keeps negative modern terms as model guidance without blocking generation", async () => {
    mocks.storyboardPanelFindFirst.mockResolvedValue({
      ...panel(),
      imagePrompt: "排除西装、汽车和现代房间，保持古代服饰与建筑。",
    });
    const preview = await previewStoryboardPanelPrompt({
      userId: "user-1",
      projectId: "project-1",
      episodeId: "episode-1",
      panelId: "panel-1",
      kind: "image",
    });

    expect(preview.compiledPrompt).toContain("前现代风貌");
    expect(preview.issues).not.toContainEqual(
      expect.objectContaining({ code: "story_world_conflict" }),
    );
  });

  it("previews the audiovisual contract without requiring a reference for text-to-video", async () => {
    const preview = await previewStoryboardPanelPrompt({
      userId: "user-1",
      projectId: "project-1",
      episodeId: "episode-1",
      panelId: "panel-1",
      kind: "video",
      mode: "reference",
      duration: "10s",
      ratio: "16:9",
      resolution: "1080p",
    });

    expect(preview.issues).toEqual([]);
    expect(preview.referenceCount).toBe(0);
    expect(preview.sources).toContainEqual(expect.objectContaining({ key: "frame_mode", value: "文生视频" }));
    expect(preview.submissionMode).toBe("compiled");
    expect(preview.basePrompt).toBe("林玄后退一步");
    expect(preview.compiledPrompt).toContain(preview.basePrompt);
    expect(preview.finalPrompt).toBe(preview.compiledPrompt);
    expect(preview.finalPrompt).toContain("生成完整声画视频");
    expect(preview.safetyRewrites).toEqual([]);
    expect(preview.sources).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          key: "submission_mode",
          value: "完整视频提示词与镜头声音一起提交",
        }),
        expect.objectContaining({
          key: "audio_mode",
          value: expect.stringContaining("full ·"),
        }),
      ]),
    );
    expect(preview.sources).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ key: "dialogue_timing" }),
        expect.objectContaining({ key: "visual_profiles" }),
      ]),
    );
  });

  it("uses the published voice order and selected image for the same named references in preview and submission", async () => {
    const input = {
      userId: "user-1", projectId: "project-1", episodeId: "episode-1", panelId: "panel-1",
      channelId: "channel-1", model: "agnes-video-2.5-flash", mode: "reference" as const, resolution: "720p",
    };
    mocks.channelFindFirst.mockResolvedValue({ protocol: "openai-compatible", models: [{ capabilitiesJson: "{}" }] });
    mocks.storyboardPanelFindFirst.mockResolvedValue({
      ...panel(), videoPrompt: "0–4秒 @林玄后退一步，#林玄低声发问，#其他人答话。", charactersJson: '["林玄"]', locationName: null,
      voiceLines: [
        { speaker: "林玄", content: "有人标记了@林玄吗？", delivery: "dialogue", voiceProfilePrompt: "压低声音",
          voicePreset: { id: "voice-a", userId: "user-1", projectId: "project-1", language: "中文", sampleAssetId: "sample-a" } },
        { speaker: "其他人", content: "是我。", delivery: "dialogue",
          voicePreset: { id: "voice-b", userId: "user-1", projectId: null, sampleAssetId: "sample-b" } },
        { speaker: "画外音", content: "远处传来响声。", delivery: "voiceover",
          voicePreset: { id: "foreign", userId: "another-user", projectId: null, sampleAssetId: "private", description: "私有音色" } },
      ],
    });
    mocks.characterFindMany.mockResolvedValue([{ name: "林玄", appearances: [{ imageAsset: {
      id: "subject", url: "data:image/png;base64,AQID", storageKey: null, mimeType: "image/png",
    } }] }]);
    const sampleAsset = (name: string) => ({ storageKey: `${name}.mp3`, task: { userId: "user-1" }, mimeType: "audio/mpeg" });
    mocks.voicePresetFindMany.mockResolvedValue([{ id: "voice-b", sampleAsset: sampleAsset("b") }, { id: "voice-a", sampleAsset: sampleAsset("a") }]);

    const preview = await previewStoryboardPanelPrompt({ ...input, kind: "video" });
    expect(preview.issues.filter(issue => issue.blocking)).toEqual([]);
    expect(preview.voiceReferences).toEqual(["林玄", "其他人"]);
    expect(preview.references).toMatchObject([{ assetId: "subject", role: "reference_image" }]);
    expect(preview.finalPrompt).toContain("林玄 (Reference image 1)后退一步，林玄 (Reference audio 1)低声发问，其他人 (Reference audio 2)答话");
    expect(preview.finalPrompt).toContain("林玄：语言 中文，压低声音");
    expect(preview.finalPrompt).toContain("有人标记了@林玄吗？");
    await createStoryboardPanelVideoTask({ ...input, previewRequestHash: preview.requestHash, previewConfigurationHash: preview.configurationHash });
    const { request } = mocks.taskCreate.mock.calls[0][0];
    expect(request.prompt).toBe(preview.finalPrompt);
    expect(request.referenceImages).toEqual(preview.references);
    expect(request.referenceAudios.map((audio: { url: string }) => audio.url)).toEqual(["stored:a.mp3", "stored:b.mp3"]);
  });

  it("allows a reviewed text-only trial with multiple speakers, preserving their order", async () => {
    const input = {
      userId: "user-1", projectId: "project-1", episodeId: "episode-1", panelId: "panel-1",
      channelId: "channel-1", model: "video-model", mode: "reference" as const,
    };
    mocks.storyboardPanelFindFirst.mockResolvedValue({
      ...panel(),
      storyboard: { ...panel().storyboard, status: "director_review_required" },
      voiceLines: [
        { speaker: "甲", content: "见到他了吗？", delivery: "dialogue" },
        { speaker: "乙", content: "在楼下。", delivery: "dialogue" },
      ],
    });
    const preview = await previewStoryboardPanelPrompt({ ...input, kind: "video" });
    expect(preview.issues.filter(issue => issue.blocking)).toEqual([]);
    expect(preview.finalPrompt).toMatch(/见到他了吗？[\s\S]*在楼下。/);
    await createStoryboardPanelVideoTask({ ...input, previewRequestHash: preview.requestHash, previewConfigurationHash: preview.configurationHash });
    const { request } = mocks.taskCreate.mock.calls[0][0];
    expect(request.prompt).toBe(preview.finalPrompt);
    expect(request.referenceImages).toBeUndefined();
    expect(request.deferredSelection).toBe(true);
  });

  it.each([
    ["minimax_h3_lightx2v_v5", "missing_reference_frame"],
    ["minimax_h3_lightx2v", "first_last_required"],
  ])("keeps the required frame contract for %s", async (model, issue) => {
    const input = {
      userId: "user-1", projectId: "project-1", episodeId: "episode-1", panelId: "panel-1",
      channelId: "channel-1", model, mode: "reference" as const,
    };
    mocks.channelFindFirst.mockResolvedValue({ protocol: "autodl-comfyui", models: [{ capabilitiesJson: "{}" }] });
    const preview = await previewStoryboardPanelPrompt({ ...input, kind: "video" });
    expect(preview.issues).toContainEqual(expect.objectContaining({ code: issue, blocking: true }));
    await expect(createStoryboardPanelVideoTask(input)).rejects.toThrow(/帧|参考图/);
    expect(mocks.taskCreate).not.toHaveBeenCalled();
  });

  it("preserves the visual design when adding sound during preview", async () => {
    mocks.storyboardPanelFindFirst.mockResolvedValue({
      ...panel(),
      description: "窗外左侧自然光照亮木桌",
      videoPrompt: "weather=晴；keyLightSource=窗外日光；人物转身",
      startStateJson: JSON.stringify({
        body: "人物站在桌边",
        environmentState: {
          weather: "晴",
          keyLightSource: "窗外日光",
          lightDirection: "画左至画右",
        },
      }),
      imageAsset: { url: "data:image/png;base64,AQID", storageKey: null },
    });

    const preview = await previewStoryboardPanelPrompt({
      userId: "user-1",
      projectId: "project-1",
      episodeId: "episode-1",
      panelId: "panel-1",
      kind: "video",
      mode: "reference",
    });

    expect(preview.basePrompt).toBe(
      "weather=晴；keyLightSource=窗外日光；人物转身",
    );
    expect(preview.compiledPrompt).toContain(preview.basePrompt);
    expect(preview.finalPrompt).toBe(preview.compiledPrompt);
    expect(preview.referenceCount).toBe(1);
    expect(preview.sources).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          key: "frame_mode",
          value: "1 张分镜首帧（角色 / 场景 / 道具设定已用于生成该首帧）",
        }),
      ]),
    );
  });

  it("previews and submits the same complete sound contract despite legacy silence instructions", async () => {
    const exactPrompt =
      "深冬夜晚，韩宇从参考图姿态起身，镜头缓慢横移；不生成可辨识人声。";
    mocks.storyboardPanelFindFirst.mockResolvedValue({
      ...panel(),
      videoPrompt: exactPrompt,
      speakingCharacter: "韩宇",
      lipSyncText: "我们走吧。",
      voiceLines: [
        { speaker: "韩宇", content: "我们走吧。", delivery: "dialogue" },
        { speaker: "韩宇", content: "这一次我一定要成功。", delivery: "inner_monologue" },
        { speaker: "旁白", content: "夜色渐深。", delivery: "voiceover" },
      ],
      imageAsset: {
        url: "data:image/png;base64,AQID",
        storageKey: null,
        mimeType: "image/png",
      },
      storyboard: {
        status: "ready",
        episode: panel().storyboard.episode,
      },
    });

    const input = {
      userId: "user-1",
      projectId: "project-1",
      episodeId: "episode-1",
      panelId: "panel-1",
      channelId: "channel-1",
      model: "video-model",
      mode: "reference" as const,
      ratio: "9:16",
      resolution: "1080p",
      duration: "10s",
    };
    const preview = await previewStoryboardPanelPrompt({ ...input, kind: "video" });
    expect(preview.configurationHash).toMatch(/^[a-f0-9]{64}$/);
    expect(preview.requestHash).toMatch(/^[a-f0-9]{64}$/);
    await createStoryboardPanelVideoTask({
      ...input,
      previewConfigurationHash: preview.configurationHash,
      previewRequestHash: preview.requestHash,
    });

    const task = mocks.taskCreate.mock.calls[0][0];
    expect(task.request).toMatchObject({
      prompt: preview.finalPrompt,
      audioMode: "full",
      duration: "10s",
      ratio: "9:16",
      resolution: "1080p",
      videoMode: "reference",
    });
    expect(task.request.ratio).toBe(preview.parameters?.ratio);
    expect(task.request.resolution).toBe(preview.parameters?.resolution);
    expect(preview.parameters?.durations).toEqual([task.request.duration]);
    expect(task.request.prompt).not.toContain("不生成可辨识人声");
    expect(task.request.prompt).toContain("我们走吧。");
    expect(task.request.prompt).toContain("韩宇（心声）");
    expect(task.request.prompt).toContain("这一次我一定要成功。");
    expect(task.request.prompt).toContain("夜色渐深。");
    expect(task.request.prompt).toContain("不生成字幕");
    expect(task.request.referenceImages).toEqual([
      expect.objectContaining({ role: "first_frame" }),
    ]);
  });

  it.each(["image", "video"] as const)("previews the worker's exact sanitized %s prompt without changing the request fingerprint", async kind => {
    mocks.storyboardPanelFindFirst.mockResolvedValue({
      ...panel(), storyboard: { ...panel().storyboard, status: "ready" },
    });
    const input = {
      userId: "user-1", projectId: "project-1", episodeId: "episode-1", panelId: "panel-1",
      channelId: "channel-1", model: kind + "-model", prompt: "林玄嘴角溢出鲜血，倚墙坐下。",
    };
    const preview = await previewStoryboardPanelPrompt({ ...input, kind });
    const submit = kind === "image" ? createStoryboardPanelImageTask : createStoryboardPanelVideoTask;
    await submit({ ...input, previewRequestHash: preview.requestHash });
    const { request } = mocks.taskCreate.mock.calls[0][0];
    expect(request.prompt).toBe(preview.compiledPrompt);
    expect(preview.finalPrompt).toBe(sanitizeMediaProviderRequest(request, kind).request.prompt);
    expect(preview.finalPrompt).toContain("嘴角留有少量红色水迹");
    if (kind === "video") expect(preview.segments?.[0].prompt).toBe(preview.finalPrompt);
  });

  it("rejects a changed prompt after preview before persisting or queueing", async () => {
    const input = {
      userId: "user-1",
      projectId: "project-1",
      episodeId: "episode-1",
      panelId: "panel-1",
      channelId: "channel-1",
      model: "video-model",
      mode: "reference" as const,
      prompt: "Previewed prompt",
    };
    mocks.storyboardPanelFindFirst.mockResolvedValue({
      ...panel(),
      imageAsset: { url: "data:image/png;base64,AQID", storageKey: null, mimeType: "image/png" },
    });
    const preview = await previewStoryboardPanelPrompt({ ...input, kind: "video" });

    await expect(
      createStoryboardPanelVideoTask({
        ...input,
        prompt: "Changed after preview",
        previewConfigurationHash: preview.configurationHash,
        previewRequestHash: preview.requestHash,
      }),
    ).rejects.toThrow("重新预览");
    expect(mocks.taskCreate).not.toHaveBeenCalled();
    expect(mocks.enqueueTask).not.toHaveBeenCalled();
  });

  it("keeps an explicit frame independent from the panel's newly adopted default", async () => {
    const input = { userId: "user-1", projectId: "project-1", episodeId: "episode-1", panelId: "panel-1", channelId: "channel-1", model: "video-model", mode: "reference" as const,
      canvasReferences: [{ assetId: "pinned", url: "data:image/png;base64,AQID", role: "first_frame" as const }] };
    mocks.storyboardPanelFindFirst.mockResolvedValue({ ...panel(), imageAsset: { id: "default-a", url: "data:image/png;base64,Ag==", storageKey: null, mimeType: "image/png" } });
    const reviewed = await previewStoryboardPanelPrompt({ ...input, kind: "video" });
    mocks.storyboardPanelFindFirst.mockResolvedValue({ ...panel(), imageAsset: { id: "default-b", url: "data:image/jpeg;base64,Aw==", storageKey: null, mimeType: "image/jpeg" } });
    const updated = await previewStoryboardPanelPrompt({ ...input, kind: "video" });
    expect(updated.requestHash).toBe(reviewed.requestHash);
    await createStoryboardPanelVideoTask({ ...input, previewRequestHash: reviewed.requestHash });
    expect(mocks.taskCreate.mock.calls[0][0].request.referenceImages).toEqual(reviewed.references);
    expect(reviewed.references).toEqual([expect.objectContaining({ assetId: "pinned", mimeType: undefined, storageKey: undefined })]);
  });

  it("shows the actual H3 15-second resolution instead of unsupported 1080p", async () => {
    mocks.channelFindFirst.mockResolvedValue({
      protocol: "autodl-comfyui", models: [{ capabilitiesJson: "{}" }],
    });
    const preview = await previewStoryboardPanelPrompt({
      userId: "user-1", projectId: "project-1", episodeId: "episode-1", panelId: "panel-1",
      kind: "video", channelId: "channel-1", model: "minimax_h3_lightx2v_v5_15s",
      ratio: "16:9", resolution: "1080p", duration: "15s",
    });
    expect(preview.maxDurationSeconds).toBe(15);
    expect(preview.sources).toContainEqual({ key: "output", label: "输出规格", value: "16:9 · 768p横" });
    expect(preview.segments).toHaveLength(1);
  });

  it("generates storyboard first frames in the configured video ratio", async () => {
    mocks.storyboardPanelFindFirst.mockResolvedValue({
      ...panel(),
      imageAssetId: "existing-image",
      videoAssetId: "existing-video",
      storyboard: {
        status: "ready",
        episode: panel().storyboard.episode,
      },
    });

    await createStoryboardPanelImageTask({
      userId: "user-1",
      projectId: "project-1",
      episodeId: "episode-1",
      panelId: "panel-1",
      channelId: "channel-1",
      model: "image-model",
      mediaDefaults: {
        imageGenerationRatio: "1:1",
        imageGenerationResolution: "1k",
        imageGenerationCount: 1,
        imageGenerationQuality: "high",
        videoGenerationRatio: "16:9",
        videoGenerationResolution: "1080p",
        videoGenerationDuration: "10s",
      },
    });

    expect(mocks.taskCreate.mock.calls[0][0].request.ratio).toBe("16:9");
    expect(mocks.taskCreate.mock.calls[0][0].request.deferredSelection).toBe(true);
    expect(mocks.storyboardPanelUpdate).not.toHaveBeenCalled();
  });

  it("creates one persisted task per local video segment", async () => {
    mocks.providerModelFindFirst.mockResolvedValue({
      capabilitiesJson: JSON.stringify({ maxDurationSeconds: 15 }),
    });
    mocks.storyboardPanelFindFirst.mockResolvedValue({
      ...panel(),
      imageAssetId: "existing-image",
      videoAssetId: "existing-video",
      description: "韩宇看向铁盒。韩子枫打开盒盖。古籍泛起微光。",
      propsJson: '["铁盒"]',
      worldContextJson: JSON.stringify({ assetBindings: {
        links: [{ kind: "prop", id: "box", name: "铁盒", cue: "铁盒：银色暗纹" }],
      } }),
      durationSeconds: 18,
      voiceLines: [
        { speaker: "韩宇", content: "这是什么？", delivery: "dialogue" },
        { speaker: "韩子枫", content: "收好。", delivery: "dialogue" },
      ],
      videoPrompt:
        "场景：简陋屋舍\n可见画面与动作：完整动作\n仅生成静音视频。",
      imageAsset: {
        url: "data:image/png;base64,AQID",
        storageKey: null,
        mimeType: "image/png",
      },
    });

    const input = {
      userId: "user-1",
      projectId: "project-1",
      episodeId: "episode-1",
      panelId: "panel-1",
      channelId: "channel-1",
      model: "video-model",
      mode: "reference" as const,
    };
    const preview = await previewStoryboardPanelPrompt({ ...input, kind: "video" });
    const result = await createStoryboardPanelVideoTask({ ...input, previewRequestHash: preview.requestHash });

    expect(result.tasks).toHaveLength(2);
    expect(
      mocks.taskCreate.mock.calls.map(([task]) => task.request.duration),
    ).toEqual(["9s", "9s"]);
    const prompts = mocks.taskCreate.mock.calls.map(([task]) => task.request.prompt);
    expect(prompts).toEqual(preview.segments?.map(segment => segment.prompt));
    expect(prompts.every(prompt => prompt.includes("铁盒：银色暗纹"))).toBe(true);
    expect(preview.sources).toContainEqual(expect.objectContaining({ key: "visual_profiles", value: "铁盒" }));
    expect(prompts[0]).toContain("韩宇看向铁盒");
    expect(prompts[0]).not.toContain("古籍泛起微光");
    expect(prompts[1]).toContain("古籍泛起微光");
    expect(prompts[1]).not.toContain("韩宇看向铁盒");
    expect(prompts[0]).toContain("这是什么？");
    expect(prompts[0]).not.toContain("收好。");
    expect(prompts[1]).toContain("收好。");
    expect(prompts[1]).not.toContain("这是什么？");
    // Generating candidates must preserve adopted media; segment rows are created on adoption.
    expect(mocks.storyboardVideoSegmentUpsert).not.toHaveBeenCalled();
    expect(mocks.storyboardVideoSegmentDeleteMany).not.toHaveBeenCalled();
    expect(mocks.taskCreate.mock.calls.map(([task]) => task.request.videoSegmentIndex)).toEqual([0, 1]);
    expect(mocks.taskCreate.mock.calls.every(([task]) => task.request.deferredSelection === true)).toBe(true);
    expect(mocks.storyboardPanelUpdate).not.toHaveBeenCalled();
    expect(mocks.taskCreate.mock.calls[0][0].request.generationId).toBe(mocks.taskCreate.mock.calls[1][0].request.generationId);
  });
});

function panel() {
  return {
    id: "panel-1",
    storyboardId: "storyboard-1",
    panelIndex: 0,
    linkedToNextPanel: false,
    description: "林玄受创",
    durationSeconds: 4,
    imagePrompt: "林玄嘴角溢出鲜血",
    videoPrompt: "林玄后退一步",
    firstLastFramePrompt: null,
    actingNotesJson: JSON.stringify({
      characters: [
        {
          name: "林玄",
          emotion: "受创后警觉",
          action: "后退并稳住重心",
          expression: "压住痛感",
          beats: [
            {
              startSecond: 0,
              endSecond: 4,
              objective: "稳住呼吸再判断来袭方向",
              subtext: "不能露出破绽",
              action: "后退一步",
              expression: "目光收紧",
              gazeTarget: "来袭方向",
              reactionTo: "B1",
            },
          ],
        },
      ],
    }),
    photographyRules: JSON.stringify({
      composition: "保持林玄与来袭方向同框",
      cameraPosition: "侧前方",
    }),
    startStateJson: JSON.stringify({ body: "林玄站立" }),
    endStateJson: JSON.stringify({ body: "林玄后退后站稳" }),
    motionBeatsJson: JSON.stringify([
      { startSecond: 0, endSecond: 4, action: "林玄后退一步" },
    ]),
    worldContextJson: JSON.stringify({ technique: "护体诀" }),
    vfxCuesJson: JSON.stringify([]),
    sfxCuesJson: JSON.stringify([]),
    sourceEvidenceJson: JSON.stringify(["林玄受创后退。"]),
    charactersJson: "[]",
    propsJson: "[]",
    locationName: null,
    imageAsset: null,
    storyboard: {
      status: "ready",
      episode: {
        description: "雨夜中的短暂交锋",
        novelText: "入夜后，林玄在雨中迎敌。",
      },
    },
  };
}
