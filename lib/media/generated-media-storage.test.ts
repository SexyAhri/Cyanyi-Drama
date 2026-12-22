import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  downloadAndStoreMedia: vi.fn(),
  storeMediaBytes: vi.fn(),
  stripAudioFromVideoUrl: vi.fn(),
  stripAudioFromVideoBytes: vi.fn(),
  inspectVideoBytes: vi.fn(),
  inspectImageBytes: vi.fn(),
}));

vi.mock("@/lib/providers/local/ffmpeg-video", () => ({
  stripAudioFromVideoUrl: mocks.stripAudioFromVideoUrl,
  stripAudioFromVideoBytes: mocks.stripAudioFromVideoBytes,
  inspectVideoBytes: mocks.inspectVideoBytes,
}));

vi.mock("@/lib/storage", () => ({
  downloadAndStoreMedia: mocks.downloadAndStoreMedia,
  storeMediaBytes: mocks.storeMediaBytes,
}));
vi.mock("@/lib/providers/local/image-inspection", () => ({ inspectImageBytes: mocks.inspectImageBytes }));

import { storeGeneratedMediaAsset } from "./generated-media-storage";

beforeEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("generated media storage", () => {
  it("stores the bytes already measured for billing without following the provider URL again", async () => {
    vi.stubGlobal("fetch", vi.fn());
    const bytes = Uint8Array.from([1, 3, 5]);
    await storeGeneratedMediaAsset({
      asset: { id: "one", kind: "video", url: "https://expired.invalid/clip", metadata: { protocol: "grok-video" } },
      verifiedVideo: bytes, storageKey: "one.mp4", stripVideoAudio: false,
    });
    expect(globalThis.fetch).not.toHaveBeenCalled();
    expect(mocks.storeMediaBytes).toHaveBeenCalledWith(bytes, "one.mp4", "video/mp4");
  });

  it.each([
    { stripVideoAudio: false },
    { stripVideoAudio: true },
    { stripVideoAudio: false, videoValidation: { requireAudio: true } },
  ])("enforces official video download policy before saving, stripping or inspecting ($stripVideoAudio)", async options => {
    vi.stubGlobal("fetch", vi.fn());
    await expect(storeGeneratedMediaAsset({
      asset: { id: "v", kind: "video", url: "https://127.0.0.1/x", metadata: { protocol: "runway-video" } },
      storageKey: "v.mp4", ...options,
    })).rejects.toThrow("MEDIA_DOWNLOAD_FAILED:403");
    expect(globalThis.fetch).not.toHaveBeenCalled();
    expect(mocks.stripAudioFromVideoUrl).not.toHaveBeenCalled();
    expect(mocks.stripAudioFromVideoBytes).not.toHaveBeenCalled();
    expect(mocks.inspectVideoBytes).not.toHaveBeenCalled();
    expect(mocks.storeMediaBytes).not.toHaveBeenCalled();
  });

  it("shares verified video bytes across audio stripping, inspection and saving", async () => {
    vi.stubGlobal("fetch", vi.fn());
    const stripped = Uint8Array.from([4, 5, 6]);
    mocks.stripAudioFromVideoBytes.mockResolvedValue(stripped);
    mocks.inspectVideoBytes.mockResolvedValue({ hasAudio: false, durationSeconds: 5 });
    const asset = { id: "v", kind: "video" as const, url: "data:video/mp4;base64,AQID", metadata: { protocol: "vertex-veo" } };
    await storeGeneratedMediaAsset({
      asset, storageKey: "v.mp4", stripVideoAudio: true, videoValidation: { requireAudio: true },
    });
    expect(globalThis.fetch).not.toHaveBeenCalled();
    expect(mocks.stripAudioFromVideoUrl).not.toHaveBeenCalled();
    expect(mocks.stripAudioFromVideoBytes).toHaveBeenCalledWith(Buffer.from([1, 2, 3]));
    expect(mocks.inspectVideoBytes).toHaveBeenCalledWith(stripped, { requireAudio: false });
    expect(mocks.storeMediaBytes).toHaveBeenCalledWith(stripped, "v.mp4", "video/mp4");
    expect(asset).toMatchObject({ durationSeconds: 5 });
  });

  it("records actual image dimensions and ratio mismatch instead of trusting provider claims", async () => {
    mocks.inspectImageBytes.mockResolvedValue({ width: 1536, height: 1024, method: "ffmpeg_decoded" });
    const asset = { id: "image", kind: "image" as const, url: "data:image/png;base64,AQID", width: 1920, height: 1080, metadata: {} };
    await storeGeneratedMediaAsset({ asset, storageKey: "image.png", stripVideoAudio: false, expectedImageRatio: "16:9" });
    expect(mocks.inspectImageBytes).toHaveBeenCalledWith(Uint8Array.from([1, 2, 3]));
    expect(asset).toMatchObject({ width: 1536, height: 1024, metadata: { imageInspection: { width: 1536, height: 1024, requestedRatio: "16:9", aspectMismatch: true } } });
    expect(mocks.storeMediaBytes).toHaveBeenCalledOnce();
  });
  it("stores a stripped storyboard video instead of the provider source", async () => {
    const stripped = Uint8Array.from([1, 2, 3]);
    mocks.stripAudioFromVideoUrl.mockResolvedValue(stripped);
    mocks.storeMediaBytes.mockResolvedValue("projects/p1/media/video/v1.mp4");

    const storageKey = await storeGeneratedMediaAsset({
      asset: {
        id: "video-1",
        kind: "video",
        url: "https://provider.test/video.mp4",
        mimeType: "video/mp4",
      },
      storageKey: "projects/p1/media/video/v1.mp4",
      stripVideoAudio: true,
    });

    expect(storageKey).toBe("projects/p1/media/video/v1.mp4");
    expect(mocks.stripAudioFromVideoUrl).toHaveBeenCalledWith(
      "https://provider.test/video.mp4",
    );
    expect(mocks.storeMediaBytes).toHaveBeenCalledWith(
      stripped,
      "projects/p1/media/video/v1.mp4",
      "video/mp4",
    );
    expect(mocks.downloadAndStoreMedia).not.toHaveBeenCalled();
  });

  it("keeps the normal download path when stripping is not required", async () => {
    mocks.storeMediaBytes.mockResolvedValue("projects/p1/media/video/v2.mp4");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(Uint8Array.from([4, 5, 6]), {
      status: 200,
      headers: { "Content-Type": "video/mp4" },
    })));
    const phases: string[] = [];

    const stored = await storeGeneratedMediaAsset({
      asset: {
        id: "video-2",
        kind: "video",
        url: "https://provider.test/lipsync.mp4",
        mimeType: "video/mp4",
      },
      storageKey: "projects/p1/media/video/v2.mp4",
      stripVideoAudio: false,
      onExecutionPhase: async phase => { phases.push(phase); },
    });

    expect(stored).toBe("projects/p1/media/video/v2.mp4");
    expect(globalThis.fetch).toHaveBeenCalledOnce();
    expect(mocks.storeMediaBytes).toHaveBeenCalledWith(
      Uint8Array.from([4, 5, 6]),
      "projects/p1/media/video/v2.mp4",
      "video/mp4",
    );
    expect(phases).toEqual(["downloading", "saving"]);
    expect(mocks.stripAudioFromVideoUrl).not.toHaveBeenCalled();
  });

  it("aborts a timed out provider-result download before saving", async () => {
    const controller = new AbortController();
    controller.abort(new Error("MEDIA_PHASE_TIMEOUT:downloading"));
    const fetchMock = vi.fn((_url: string, init?: RequestInit) => {
      if (init?.signal?.aborted) return Promise.reject(init.signal.reason);
      return Promise.resolve(new Response(new Uint8Array([1]), { status: 200 }));
    });
    vi.stubGlobal("fetch", fetchMock);
    const phases: string[] = [];

    await expect(storeGeneratedMediaAsset({
      asset: { id: "video-3", kind: "video", url: "https://provider.test/slow.mp4", mimeType: "video/mp4" },
      storageKey: "projects/p1/media/video/v3.mp4",
      stripVideoAudio: false,
      signal: controller.signal,
      onExecutionPhase: async phase => { phases.push(phase); },
    })).rejects.toThrow("MEDIA_PHASE_TIMEOUT:downloading");

    expect(phases).toEqual(["downloading"]);
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(mocks.storeMediaBytes).not.toHaveBeenCalled();
  });
});
