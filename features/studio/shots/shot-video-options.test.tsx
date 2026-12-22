import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { videoOptions, videoSubmitIssue } from "@/components/video-options";
import { officialVideoModel, officialVideoServices } from "@/lib/providers/media/official/catalog";
import { runtimeSettingsSchema } from "@/lib/settings/runtime-contract";
import { generateStudioPanelBatch, generateStudioPanelVideo, loadStudioModels, preflightStudioPanelBatch } from "../api";
import { ShotVideoOptions, useShotVideoOptions } from "./shot-video-options";
import type { StudioModelOption } from "../types";

afterEach(() => vi.unstubAllGlobals());

function Controls({ model }: { model: StudioModelOption }) {
  const settings = useShotVideoOptions(model, { videoRatio: "9:16", videoResolution: "720p" });
  return settings && <ShotVideoOptions options={settings} locale="zh-CN" disabled={false} />;
}

describe("官方视频创作参数", () => {
  it("只给已勾选的官方模型套用规格，兼容渠道同名模型不修改", async () => {
    const model = { id: "model", modelId: "MiniMax-Hailuo-2.3-Fast", name: "海螺", type: "video", selected: true };
    const models = [model, { ...model, modelId: "MiniMax-H3", selected: false }];
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(Response.json({ channels: [
      { id: "minimax", protocol: "minimax-video", models },
      { id: "gateway", protocol: "openai-compatible", models },
    ] })));
    const result = await loadStudioModels(undefined, true);
    expect(result).toHaveLength(2);
    expect(result[0]).toMatchObject({ requiresReference: true, maxReferenceImages: 1, durationOptions: [6, 10] });
    expect(result[1].requiresReference).toBe(false);
    expect(result[1].durationOptions).toBeUndefined();
    const controls = renderToStaticMarkup(<Controls model={result[0]} />);
    expect(controls).toContain("768p");
    expect(controls).toContain("按镜头");
    expect(renderToStaticMarkup(<Controls model={result[1]} />)).toBe("");
  });

  it("按清晰度限制时长，切换清晰度时替换失效选项", () => {
    const model = officialVideoModel("minimax-video", "MiniMax-Hailuo-2.3")!;
    expect(videoOptions(model, { resolution: "768p", duration: "10s" })).toMatchObject({ duration: "10s", durations: ["6s", "10s"] });
    expect(videoOptions(model, { resolution: "1080p", duration: "10s" })).toMatchObject({ duration: "6s", durations: ["6s"] });
    const veo = officialVideoModel("vertex-veo", "veo-3.1-generate-001")!;
    expect(videoOptions(veo, { resolution: "4k", duration: "4s", ratio: "3:2" })).toMatchObject({ duration: "8s", ratio: "16:9" });
  });

  it("配置字段接受全部官方模型规格，按模型检查首尾帧与多图", () => {
    const schema = runtimeSettingsSchema.shape;
    const image = { url: "https://example.com/frame.png" };
    for (const { protocol, models } of officialVideoServices) {
      for (const model of models) {
        model.resolutions.forEach(value => schema.videoGenerationResolution.parse(value));
        model.ratios?.forEach(value => schema.videoGenerationRatio.parse(value));
        model.durations.forEach(value => schema.videoGenerationDuration.parse(value + "s"));
        expect(videoSubmitIssue(protocol, model, { referenceImages: Array(model.maxImages + 1).fill(image) })).toBeTruthy();
        expect(videoSubmitIssue(protocol, model, { referenceImages: Array(model.minImages ?? 0).fill(image) })).toBe("");
      }
    }
    expect(schema.videoGenerationDuration.safeParse("61s").success).toBe(false);
  });

  it("单镜和批次向预检与生成接口传递相同的实际规格", async () => {
    const fetchMock = vi.fn().mockImplementation(async () => Response.json({}));
    vi.stubGlobal("fetch", fetchMock);
    const spec = { channelId: "vidu", model: "viduq3-pro", resolution: "540p", duration: "7s", ratio: "9:16" };
    const batch = { ...spec, kind: "video" as const, items: [{ panelId: "shot" }] };
    await preflightStudioPanelBatch("p", "e", batch);
    await generateStudioPanelVideo("p", "e", "shot", spec);
    await generateStudioPanelBatch("p", "e", batch);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    for (const [, init] of fetchMock.mock.calls) expect(JSON.parse(init.body)).toMatchObject(spec);
  });
});
