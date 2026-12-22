import { beforeEach, describe, expect, it, vi } from "vitest";

const fetchWithProviderRetry = vi.hoisted(() => vi.fn());

vi.mock("@/lib/providers/http", () => ({ fetchWithProviderRetry }));

import { openAiCompatibleMediaProvider } from "./openai-compatible";

beforeEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe("OpenAI-compatible media provider", () => {
  it.each([1, 1.2, 1.5, 2, undefined])("uses only the speed in the stored speech request (%s)", async (speed) => {
    fetchWithProviderRetry.mockResolvedValue(Response.json({ url: "https://cdn.test/speech.mp3" }));
    await openAiCompatibleMediaProvider.generate({
      protocol: "openai-compatible", providerKey: "custom", baseUrl: "https://provider.test/v1",
      apiKey: "test", model: "tts-1", kind: "audio",
      request: { input: "别回头。", voice: "nova", ...(speed === undefined ? {} : { speed }) },
    });
    const [url, init] = fetchWithProviderRetry.mock.calls[0];
    expect(url).toBe("https://provider.test/v1/audio/speech");
    expect(JSON.parse(init.body)).toStrictEqual({
      model: "tts-1", input: "别回头。", voice: "nova", response_format: "mp3",
      ...(speed === undefined ? {} : { speed }),
    });
  });

  it("sends an explicit image count for text-to-image requests", async () => {
    fetchWithProviderRetry.mockResolvedValue(
      Response.json({ data: [{ url: "https://cdn.test/shot.png" }] }),
    );

    await openAiCompatibleMediaProvider.generate({
      protocol: "openai-compatible",
      providerKey: "custom",
      baseUrl: "https://provider.test/v1",
      apiKey: "key-1",
      model: "gpt-image-2",
      kind: "image",
      request: {
        prompt: "cinematic shot",
        ratio: "1:1",
        resolution: "2k",
        count: 3,
        quality: "high",
      },
    });

    expect(fetchWithProviderRetry.mock.calls[0][0]).toBe(
      "https://provider.test/v1/images/generations",
    );
    expect(
      JSON.parse(fetchWithProviderRetry.mock.calls[0][1].body as string),
    ).toEqual({
      model: "gpt-image-2",
      prompt: "cinematic shot",
      size: "2048x2048",
      n: 3,
      quality: "high",
    });
  });

  it("embeds reference images before calling an external image endpoint", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(Uint8Array.from([137, 80, 78, 71]), {
          status: 200,
          headers: { "Content-Type": "image/png" },
        }),
      ),
    );
    fetchWithProviderRetry.mockResolvedValue(
      Response.json({ data: [{ url: "https://cdn.test/shot.png" }] }),
    );

    await openAiCompatibleMediaProvider.generate({
      protocol: "openai-compatible",
      providerKey: "custom",
      baseUrl: "https://provider.test/v1",
      apiKey: "key-1",
      model: "gpt-image-2",
      kind: "image",
      request: {
        prompt: "cinematic shot",
        ratio: "16:9",
        referenceImages: [
          {
            url: "http://localhost:3000/api/files/reference.png",
            mimeType: "image/png",
          },
        ],
      },
    });

    expect(fetch).toHaveBeenCalledWith(
      "http://localhost:3000/api/files/reference.png",
      { cache: "no-store" },
    );
    expect(fetchWithProviderRetry.mock.calls[0][0]).toBe(
      "https://provider.test/v1/images/edits",
    );
    const requestBody = fetchWithProviderRetry.mock.calls[0][1].body as FormData;
    expect(requestBody).toBeInstanceOf(FormData);
    expect(requestBody.get("model")).toBe("gpt-image-2");
    expect(requestBody.getAll("image[]")).toHaveLength(1);
    expect(requestBody.get("response_format")).toBeNull();
  });

  it("accepts inline base64 image output when URL format is unavailable", async () => {
    fetchWithProviderRetry.mockResolvedValue(
      Response.json({ data: [{ b64_json: "AQID" }] }),
    );

    const assets = await openAiCompatibleMediaProvider.generate({
      protocol: "openai-compatible",
      providerKey: "custom",
      baseUrl: "https://provider.test/v1",
      apiKey: "key-1",
      model: "gpt-image-2",
      kind: "image",
      request: { prompt: "cinematic shot" },
    });

    expect(assets[0].url).toBe("data:image/png;base64,AQID");
  });

  it("does not silently discard references when the provider rejects them", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(Uint8Array.from([1, 2, 3]), {
          status: 200,
          headers: { "Content-Type": "image/png" },
        }),
      ),
    );
    fetchWithProviderRetry.mockResolvedValue(
      Response.json(
        { error: { message: "reference images are not supported" } },
        { status: 400 },
      ),
    );

    await expect(
      openAiCompatibleMediaProvider.generate({
        protocol: "openai-compatible",
        providerKey: "custom",
        baseUrl: "https://provider.test/v1",
        apiKey: "key-1",
        model: "gpt-image-2",
        kind: "image",
        request: {
          prompt: "shot",
          referenceImages: [
            { url: "http://localhost:3000/api/files/reference.png" },
          ],
        },
      }),
    ).rejects.toThrow("reference images are not supported");
    expect(fetchWithProviderRetry).toHaveBeenCalledTimes(1);
  });

  it("uses a semantic first frame as the reference image in reference mode", async () => {
    fetchWithProviderRetry.mockResolvedValue(
      Response.json({ url: "https://cdn.test/shot.mp4" }),
    );

    await openAiCompatibleMediaProvider.generate({
      protocol: "openai-compatible",
      providerKey: "custom",
      baseUrl: "https://provider.test/v1",
      apiKey: "key-1",
      model: "video-model",
      kind: "video",
      request: {
        prompt: "人物从首帧自然向前移动",
        videoMode: "reference",
        referenceImages: [
          {
            url: "https://cdn.test/first-frame.png",
            role: "first_frame",
          },
        ],
      },
    });

    expect(
      JSON.parse(fetchWithProviderRetry.mock.calls[0][1].body as string),
    ).toMatchObject({
      image: ["https://cdn.test/first-frame.png"],
    });
  });
});
