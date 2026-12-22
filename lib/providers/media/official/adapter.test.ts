import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveVideoModelLimits } from "@/lib/media/video-segment-plan";
import { inferModelCapabilities } from "@/lib/agent/provider-types";
import { mediaTaskRecoveryMode } from "@/lib/queue/media-task-recovery";
import { generateProviderMedia, isMediaChannelProtocol, resumeProviderMedia } from "../registry";
import type { GenerateProviderMediaInput } from "../types";
import { officialVideoServices, officialVideoCapabilities, officialVideoModel } from "./catalog";
import { videoParameters } from "./parameters";

vi.mock("../shared", async original => ({
  ...await original<typeof import("../shared")>(), waitForProviderPoll: async () => undefined,
}));

const output = "https://cdn.example.com/file.mp4";
const grok: GenerateProviderMediaInput = {
  protocol: "grok-video", kind: "video", model: "grok-imagine-video-1.5",
  baseUrl: "https://api.grok.com/v1", apiKey: "local-dummy-credential", providerKey: "grok-video",
  request: { prompt: "镜头缓慢拉远", duration: "5s", resolution: "720p" },
};

function stub(...payloads: unknown[]) {
  const fetcher = vi.fn<(url: string, options: RequestInit) => Promise<Response>>(async () => {
    const payload = payloads.shift();
    if (!payload) throw new Error("unexpected request");
    return payload instanceof Response ? payload : Response.json(payload);
  });
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
}

afterEach(() => vi.unstubAllGlobals());

describe("official video registry", () => {
  it("restricts each model to the explicit video channel and supported options", () => {
    const names = new Set<string>();
    for (const service of officialVideoServices) {
      expect(isMediaChannelProtocol(service.protocol)).toBe(true);
      expect(service.protocol).not.toMatch(/sora/i);
      for (const model of service.models) {
        expect(officialVideoModel("openai-compatible", model.id)).toBeUndefined();
        expect(officialVideoCapabilities(service.protocol, model.id)).toMatchObject({
          modalities: ["video"], supportsAsync: true, maxReferenceImages: model.maxImages,
        });
        for (const id of [model.id, ...model.aliases ?? []]) {
          expect(inferModelCapabilities(id, "openai-compatible").modalities).toEqual(["video"]);
          expect(names.has(id.toLowerCase()), id).toBe(false);
          names.add(id.toLowerCase());
        }
      }
      expect(mediaTaskRecoveryMode({ hasProviderOutput: false, providerTaskId: "job",
        protocol: service.protocol, executionPhase: "submitted" })).toBe("resume_provider");
    }
    expect(officialVideoServices).toHaveLength(13);
  });

  it("records the task before polling, supports direct image pairs and never retries a paid POST", async () => {
    const fetcher = stub({ request_id: "clip-1" }, { status: "pending" }, { status: "done", video: { url: output } });
    const saved = vi.fn(async () => { expect(fetcher).toHaveBeenCalledTimes(1); });
    const refs = ["https://img.example.com/a.png", "https://img.example.com/b.png"].map(url => ({ url }));
    const result = await generateProviderMedia({ ...grok, onProviderTaskId: saved,
      request: { ...grok.request, referenceImages: refs, videoMode: "first-last" } });
    expect(saved).toHaveBeenCalledWith("clip-1");
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual(["videos/generations", "videos/clip-1", "videos/clip-1"].map(path => grok.baseUrl + "/" + path));
    expect(JSON.parse(String(fetcher.mock.calls[0][1].body))).toMatchObject({ duration: 5, image: refs[0], last_frame: refs[1] });
    expect(result[0]).toMatchObject({ url: output, metadata: { protocol: grok.protocol, providerTaskId: "clip-1" } });
    const failed = stub(new Response(grok.apiKey, { status: 429 }));
    await expect(generateProviderMedia(grok)).rejects.toThrow(/rate limit/);
    expect(failed).toHaveBeenCalledTimes(1);
  });

  it("recovers without reloading images, leaking credentials or resubmitting", async () => {
    const fetcher = stub({ status: "done", video: { url: output } });
    const [asset] = await resumeProviderMedia({ ...grok, request: { referenceImages: [{ url: "expired" }] } }, "job-1");
    expect(asset.url).toBe(output);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher.mock.calls[0][1]).toMatchObject({ method: "GET", redirect: "error" });
    expect(JSON.stringify(asset)).not.toContain(grok.apiKey);
  });

  it("checks the authority, media kind, duration, frame count and cancellation before network access", async () => {
    const fetcher = stub();
    await expect(generateProviderMedia({ ...grok, kind: "image" })).rejects.toThrow();
    await expect(generateProviderMedia({ ...grok, baseUrl: "https://api.grok.com.invalid/v1" })).rejects.toThrow();
    await expect(generateProviderMedia({ ...grok, request: { duration: "0s" } })).rejects.toThrow();
    await expect(generateProviderMedia({ ...grok, signal: AbortSignal.abort() })).rejects.toThrow();
    await expect(resumeProviderMedia(grok, "../other")).rejects.toThrow();
    expect(() => videoParameters("wan-video", "wan2.7-i2v", {})).toThrow(/首帧/);
    expect(() => videoParameters("minimax-video", "MiniMax-Hailuo-2.3", { resolution: "1080p", duration: "10s" })).toThrow(/6/);
    expect(resolveVideoModelLimits({ protocol: "minimax-video", model: "MiniMax-Hailuo-2.3", resolution: "1080p",
      capabilities: { durationOptions: [99], maxReferenceImages: 50 } })).toMatchObject({ maxDurationSeconds: 6, durationOptions: [6], maxReferenceImages: 1 });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("does not persist forbidden results or credentials in successful HTTP responses", async () => {
    for (const video of [{ url: output, respect_moderation: false }, { url: "https://localhost/x" }, { url: output + "?q=" + grok.apiKey }]) {
      stub({ status: "done", video });
      await expect(resumeProviderMedia(grok, "job-1")).rejects.toThrow();
    }
    stub({ request_id: grok.apiKey });
    await expect(generateProviderMedia(grok)).rejects.toThrow();
  });

  it("submits Veo to the chosen project, polls the named operation and returns inline MP4", async () => {
    const baseUrl = "https://us-central1-aiplatform.googleapis.com/v1/projects/my-demo/locations/us-central1/publishers/google";
    const model = "veo-3.1-generate-001";
    const name = "projects/12345678/locations/us-central1/publishers/google/models/" + model + "/operations/123";
    const fetcher = stub({ name }, { name }, { done: true, response: { videos: [{ bytesBase64Encoded: "YQ==" }] } });
    const input = { ...grok, protocol: "vertex-veo" as const, model, baseUrl,
      request: { audioMode: "none" as const, referenceImages: [{ url: "data:image/jpeg;base64,YQ==" }] } };
    const [asset] = await generateProviderMedia(input);
    expect(fetcher.mock.calls[0][0]).toBe(baseUrl + "/models/" + model + ":predictLongRunning");
    expect(JSON.parse(String(fetcher.mock.calls[0][1].body))).toMatchObject({
      instances: [{ image: { bytesBase64Encoded: "YQ==", mimeType: "image/jpeg" } }],
      parameters: { generateAudio: false, durationSeconds: 8, sampleCount: 1 },
    });
    expect(fetcher.mock.calls[1][0]).toBe(baseUrl + "/models/" + model + ":fetchPredictOperation");
    expect(JSON.parse(String(fetcher.mock.calls[1][1].body))).toEqual({ operationName: name });
    expect(asset.url).toBe("data:video/mp4;base64,YQ==");
  });
});
