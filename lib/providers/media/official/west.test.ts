import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { VideoInput } from "./runtime";
import { westServices } from "./west-models";
import { westDrivers } from "./west";

const fetchMock = vi.fn<typeof fetch>();
const url = "https://media.example.com/clip.mp4";
const inline = "data:image/png;base64,YWJj";
const first = "https://media.example.com/first.png";
const last = "https://media.example.com/last.png";
const prompt = "湖面泛起涟漪";

function fixture(id: string, images: string[] = []) {
  const service = westServices.find(s => s.models.some(m => m.id === id))!;
  const definition = service.models.find(m => m.id === id)!;
  const input: VideoInput = {
    protocol: service.protocol, providerKey: service.protocol,
    baseUrl: service.baseUrl, apiKey: "channel-test-token", kind: "video", mediaTaskId: "local-123",
    model: id, definition, seconds: definition.durations[0], resolution: "720p", ratio: "9:16",
    request: { prompt }, images,
  };
  return { input, driver: westDrivers[service.protocol] };
}

function reply(data: unknown) {
  fetchMock.mockResolvedValueOnce(Response.json(data));
}

function body(index = 0) {
  return JSON.parse(fetchMock.mock.calls[index][1]!.body as string);
}

beforeEach(() => {
  vi.stubEnv("PROVIDER_ALLOWED_ORIGINS", "");
  vi.stubGlobal("fetch", fetchMock.mockReset());
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("Runway tasks", () => {
  it("sends the version header on every call, maps pixel ratios and returns the first output", async () => {
    const { input, driver } = fixture("gen4.5");
    reply({ id: "task-1" });
    reply({ status: "THROTTLED" });
    reply({ status: "SUCCEEDED", output: [url] });
    await expect(driver.submit(input)).resolves.toEqual({ taskId: "task-1" });
    expect(body()).toEqual({ model: "gen4.5", promptText: prompt, duration: 5, ratio: "720:1280" });
    await expect(driver.poll!(input, "task-1")).resolves.toEqual({ pending: true });
    await expect(driver.poll!(input, "task-1")).resolves.toEqual({ url });
    expect(fetchMock.mock.calls.map(call => call[0])).toEqual([
      input.baseUrl + "/text_to_video", input.baseUrl + "/tasks/task-1", input.baseUrl + "/tasks/task-1",
    ]);
    for (const [, init] of fetchMock.mock.calls) {
      expect(init?.headers).toMatchObject({ "X-Runway-Version": "2024-11-06", Authorization: "Bearer channel-test-token" });
    }
  });

  it("preserves the image, seed zero, and square dimensions on Turbo", async () => {
    const { input, driver } = fixture("gen4_turbo", [inline]);
    reply({ id: "task-2" });
    input.request.seed = 0;
    await driver.submit({ ...input, ratio: "1:1" });
    expect(fetchMock.mock.calls[0][0]).toBe(input.baseUrl + "/image_to_video");
    expect(body()).toMatchObject({ seed: 0, ratio: "960:960", promptImage: inline });
  });
});

describe("Luma Ray 3.2", () => {
  it("converts inline first frames, uses guide frames for 10 s, and selects the video output", async () => {
    const { input, driver } = fixture("ray-3.2", [inline, last]);
    reply({ id: "task-1", state: "queued" });
    reply({ id: "task-2", state: "queued" });
    reply({ state: "completed", output: [{ type: "image", url: first }, { type: "video", url }] });
    await driver.submit(input);
    const start = { media_type: "image/png", data: "YWJj" };
    expect(body().video).toEqual({ resolution: "720p", duration: "5s", start_frame: start, end_frame: { url: last } });
    await driver.submit({ ...input, seconds: 10 });
    expect(body(1).video).toEqual({
      resolution: "720p", duration: "10s", keyframes: [start, { url: last }], keyframe_indexes: [0, 240],
    });
    await expect(driver.poll!(input, "task-2")).resolves.toEqual({ url });
    expect(fetchMock.mock.calls[2][0]).toBe(input.baseUrl + "/generations/task-2");
    expect(input.definition.price).toMatchObject({ unit: "request", estimated: true });
    expect(input.definition.price?.prices["duration=10&resolution=720p"]).toBe("6.30");
  });
});

describe("Pika public API", () => {
  it("publishes inline input via a restricted signed PUT without channel credentials", async () => {
    const { input, driver } = fixture("pika-2.5", [inline]);
    const remote = "https://cdn.pika.art/v2/media/uploads/file.png";
    const signed = "https://upload.r2.pika.art/file.png?X-Amz-Signature=mock";
    reply({ upload_url: signed, url: remote });
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
    reply({ id: "media_42", status: "queued" });
    reply({ status: "completed", output: { video: { url } } });
    await expect(driver.submit(input)).resolves.toEqual({ taskId: "media_42" });
    expect(body()).toEqual({ content_type: "image/png", size_bytes: 3 });
    expect(fetchMock.mock.calls[1][0]).toBe(signed);
    expect(fetchMock.mock.calls[1][1]).toMatchObject({ method: "PUT", redirect: "error", body: Buffer.from("abc") });
    expect(fetchMock.mock.calls[1][1]?.headers).toEqual({ "Content-Type": "image/png" });
    expect(fetchMock.mock.calls[2][0]).toBe(input.baseUrl + "/pika/pika-2.5/image-to-video");
    expect(fetchMock.mock.calls[2][1]?.headers).toMatchObject({ "X-API-Key": input.apiKey, "Idempotency-Key": input.mediaTaskId });
    expect(body(2)).toEqual({ prompt, resolution: "720p", duration_s: 5, image: remote });
    await expect(driver.poll!(input, "media_42")).resolves.toEqual({ url });
  });

  it("blocks untrusted upload origins before sending the image", async () => {
    const { input, driver } = fixture("pika-2.5", [inline]);
    reply({ upload_url: "https://upload.r2.pika.art.example.com/path", url: "https://cdn.pika.art/file" });
    await expect(driver.submit(input)).rejects.toThrow("上传地址无效");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("routes text and first/last frame requests separately and recovers missing output via content", async () => {
    const { input, driver } = fixture("pika-2.5");
    reply({ id: "media_1" });
    reply({ id: "media_2" });
    reply({ status: "completed" });
    reply({ url });
    await driver.submit(input);
    expect(body()).toEqual({ prompt, resolution: "720p", duration_s: 5, aspect_ratio: "9:16" });
    expect(input.definition.price?.prices["duration=5&resolution=1080p"]).toBe("0.63");
    await driver.submit(fixture("pikaframes", [first, last]).input);
    expect(fetchMock.mock.calls[1][0]).toBe(input.baseUrl + "/pika/pikaframes/image-to-video");
    expect(body(1)).toEqual({ prompt, resolution: "720p", images: [first, last], transition_duration_s: 5, loop: false });
    await expect(driver.poll!(input, "media_2")).resolves.toEqual({ url });
    expect(fetchMock.mock.calls[3][0]).toBe(input.baseUrl + "/jobs/media_2/content");
  });
});

describe("LTX async v2", () => {
  it("resumes via the original image endpoint even when images are unavailable", async () => {
    const { input, driver } = fixture("ltx-2-5-fast", [first, last]);
    reply({ id: "job123" });
    reply({ status: "completed", result: { video_url: url } });
    input.request.audioMode = "none";
    await expect(driver.submit({ ...input, ratio: "2:3", resolution: "4k" })).resolves.toEqual({ taskId: "image:job123" });
    expect(body()).toEqual({
      model: input.model, prompt, duration: 6, resolution: "2160x3240",
      image_uri: first, last_frame_uri: last, generate_audio: false,
    });
    await expect(driver.poll!({ ...input, images: [] }, "image:job123")).resolves.toEqual({ url });
    expect(fetchMock.mock.calls[1][0]).toBe(input.baseUrl + "/image-to-video/job123");
  });

  it("uses text-to-video and defaults to native audio", async () => {
    const { input, driver } = fixture("ltx-2-3-pro");
    reply({ id: "job123" });
    await expect(driver.submit(input)).resolves.toEqual({ taskId: "text:job123" });
    expect(body()).toEqual({ model: input.model, prompt, duration: 6, resolution: "720x1280", generate_audio: true });
    await expect(driver.poll!(input, "text:../other")).rejects.toThrow("任务标识");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

it.each([
  ["gen4.5", "job", { status: "FAILED" }],
  ["ray-3.2", "job", { state: "failed" }],
  ["pika-2.5", "job", { status: "cancelled" }],
  ["ltx-2-5-pro", "text:job", { status: "failed" }],
] as const)("rejects terminal %s failures without reflecting provider details", async (model, id, state) => {
  const { driver, input } = fixture(model);
  reply({ ...state, message: "internal-error-details" });
  await expect(driver.poll!(input, id)).rejects.toThrow(/任务失败(?:或取消)?$/);
  expect(fetchMock).toHaveBeenCalledTimes(1);
});
