import { describe, expect, it } from "vitest";

import {
  applyRuntimeSettingsToComposer,
  createDefaultComposerSettings,
  defaultImageModelOptions,
  normalizeComposerSettings,
  imageFormatOptions,
  resolveComposerModelOptions,
  setComposerMode,
} from "./composer-data";
import { DEFAULT_RUNTIME_SETTINGS } from "@/lib/settings/runtime-contract";

describe("composer model resolution", () => {
  it("limits media defaults to selected official routes and updates submitted settings", () => {
    const modelId = "MiniMax-Hailuo-2.3";
    const options = resolveComposerModelOptions([
      { id: "official", modelId, name: "海螺", protocol: "minimax-video" },
      { id: "gateway", modelId, name: "海螺", protocol: "openai-compatible", type: "video" },
    ]);
    expect(options.videoModelOptions.map(item => item.videoDefinition?.id)).toEqual([modelId, undefined]);
    const portrait = setComposerMode(createDefaultComposerSettings(options), "video");
    expect(portrait).toMatchObject({ ratio: "9:16", resolution: "768p", duration: "10s", videoDuration: "10s" });
    const start = setComposerMode(createDefaultComposerSettings(options, {
      ...DEFAULT_RUNTIME_SETTINGS, videoGenerationRatio: "16:9", videoGenerationResolution: "1080p",
    }), "video");
    expect(start).toMatchObject({ resolution: "1080p", duration: "6s", videoDuration: "6s", videoFormat: "mp4" });
    const short = normalizeComposerSettings({ ...start, videoResolution: "768p", videoDuration: "10s" }, options);
    expect(short).toMatchObject({ resolution: "768p", duration: "10s", videoDuration: "10s" });
    const gateway = normalizeComposerSettings({ ...short, videoModel: "gateway" }, options);
    expect(gateway).toMatchObject({ resolution: "1080p", duration: "10s" });
  });

  it("does not expose text models as video models", () => {
    const options = resolveComposerModelOptions([
      { id: "gpt-5-mini", name: "gpt-5-mini" },
      { id: "deepseek-chat", name: "deepseek-chat" },
    ]);

    expect(options.imageModelOptions).toEqual(defaultImageModelOptions);
    expect(options.videoModelOptions).toEqual([]);
  });

  it("detects image and video models from runtime models", () => {
    const options = resolveComposerModelOptions([
      { id: "gpt-image-2-4k", name: "gpt-image-2-4k" },
      { id: "grok-image", name: "grok-image" },
      { id: "grok-imagine-image", name: "grok-imagine-image" },
      { id: "nano-banana-2-4k", name: "nano-banana-2-4k" },
      { id: "seedream-4.0", name: "Seedream 4.0" },
      { id: "doubao-video", name: "Doubao Video" },
      {
        id: "doubao-seedance-2.0-fast-1080p",
        name: "doubao-seedance-2.0-fast-1080p",
      },
      { id: "grok-imagine-video", name: "grok-imagine-video" },
      { id: "sora-2-12s", name: "sora-2-12s" },
      { id: "veo-3", name: "Veo 3" },
    ]);

    expect(options.imageModelOptions.map((option) => option.id)).toEqual([
      "gpt-image-2-4k",
      "grok-image",
      "grok-imagine-image",
      "nano-banana-2-4k",
      "seedream-4.0",
    ]);
    expect(options.videoModelOptions.map((option) => option.id)).toEqual([
      "doubao-video",
      "doubao-seedance-2.0-fast-1080p",
      "grok-imagine-video",
      "sora-2-12s",
      "veo-3",
    ]);
  });

  it("normalizes invalid selected model ids", () => {
    const runtimeOptions = resolveComposerModelOptions([
      { id: "flux-dev", name: "Flux Dev" },
      { id: "seedance-1.0-pro", name: "Seedance 1.0 Pro" },
    ]);

    const settings = normalizeComposerSettings(
      {
        ...createDefaultComposerSettings(),
        imageModel: "missing-image-model",
        videoModel: "missing-video-model",
      },
      runtimeOptions,
    );

    expect(settings.imageModel).toBe("flux-dev");
    expect(settings.videoModel).toBe("seedance-1.0-pro");
  });

  it("keeps image output format fixed to png", () => {
    const settings = normalizeComposerSettings({
      ...createDefaultComposerSettings(),
      imageFormat: "webp",
    });

    expect(imageFormatOptions.map((option) => option.id)).toEqual(["png"]);
    expect(settings.imageFormat).toBe("png");
  });

  it("preserves reference images while normalizing models", () => {
    const settings = normalizeComposerSettings({
      ...createDefaultComposerSettings(),
      mode: "image",
      referenceImages: [
        {
          url: "https://example.com/reference.png",
          width: 1024,
          height: 1024,
          format: "png",
        },
      ],
    });

    expect(settings.referenceImages).toEqual([
      {
        url: "https://example.com/reference.png",
        width: 1024,
        height: 1024,
        format: "png",
      },
    ]);
  });

  it("migrates legacy single reference image into referenceImages", () => {
    const settings = normalizeComposerSettings({
      ...createDefaultComposerSettings(),
      mode: "image",
      referenceImage: {
        url: "https://example.com/reference.png",
        width: 1024,
        height: 1024,
        format: "png",
      },
    });

    expect(settings.referenceImages).toEqual([
      {
        url: "https://example.com/reference.png",
        width: 1024,
        height: 1024,
        format: "png",
      },
    ]);
  });

  it("keeps independent image and video defaults when switching modes", () => {
    const settings = applyRuntimeSettingsToComposer(
      createDefaultComposerSettings(),
      {
        ...DEFAULT_RUNTIME_SETTINGS,
        imageGenerationRatio: "3:2",
        imageGenerationResolution: "4k",
        imageGenerationCount: 3,
        videoGenerationRatio: "9:16",
        videoGenerationResolution: "720p",
        videoGenerationDuration: "5s",
      },
    );

    expect(setComposerMode(settings, "image")).toMatchObject({
      ratio: "3:2",
      resolution: "4k",
      imageCount: 3,
    });
    expect(setComposerMode(settings, "video")).toMatchObject({
      ratio: "9:16",
      resolution: "720p",
      duration: "5s",
    });
  });
});
