// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { selectPriceSpec } from "@/lib/model-catalog/specification";
import { cloudDrivers } from "./cloud";
import { cloudServices } from "./cloud-models";
import type { VideoInput } from "./runtime";

const first = "data:image/png;base64,aW1n";
const last = "https://assets.invalid/last.png";
const url = "https://assets.invalid/clip.mp4";
const upstream = vi.fn<typeof fetch>();

function input(model: string, images: string[] = []): VideoInput {
  const service = cloudServices.find(item => item.models.some(definition => definition.id === model))!;
  const definition = service.models.find(item => item.id === model)!;
  return {
    model, images, definition, protocol: service.protocol as VideoInput["protocol"],
    providerKey: "fixture", apiKey: service.protocol === "jimeng-video" ? "AKLTtest:fixture-secret" : "fixture-secret",
    kind: "video", baseUrl: service.baseUrl, request: { prompt: "镜头推进" },
    resolution: definition.resolutions[0], seconds: definition.durations[0], ratio: "9:16",
  };
}

function respond(...responses: unknown[]) {
  for (const value of responses) upstream.mockResolvedValueOnce(Response.json(value));
}

function body(index = 0) {
  return JSON.parse(String(upstream.mock.calls[index][1]?.body));
}

beforeEach(() => {
  vi.stubEnv("PROVIDER_ALLOWED_ORIGINS", "");
  vi.stubGlobal("fetch", upstream.mockReset());
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("百炼万相", () => {
  const driver = cloudDrivers["wan-video"];

  it("posts native 2.7 keyframes, polls without re-submitting and resolves the result", async () => {
    const request = input("wan2.7-i2v", [first, last]);
    request.request.referenceImages = [{ url: first, role: "first_frame" }, { url: last, role: "last_frame" }];
    respond({ output: { task_id: "task-1" } }, { output: { task_status: "RUNNING" } },
      { output: { task_status: "SUCCEEDED", video_url: url } });
    await expect(driver.submit(request)).resolves.toEqual({ taskId: "task-1" });
    expect(upstream).toHaveBeenCalledWith("https://dashscope.aliyuncs.com/api/v1/services/aigc/video-generation/video-synthesis", expect.objectContaining({
      method: "POST", redirect: "error",
      headers: { "Content-Type": "application/json", "X-DashScope-Async": "enable", Authorization: "Bearer fixture-secret" },
    }));
    expect(body()).toEqual({
      model: "wan2.7-i2v",
      input: { prompt: "镜头推进", media: [{ type: "first_frame", url: first }, { type: "last_frame", url: last }] },
      parameters: { duration: 5, resolution: "720P", prompt_extend: false },
    });
    await expect(driver.poll!(request, "task-1")).resolves.toEqual({ pending: true });
    await expect(driver.poll!(request, "task-1")).resolves.toEqual({ url });
    expect(upstream).toHaveBeenLastCalledWith(request.baseUrl + "/tasks/task-1", expect.objectContaining({ method: "GET" }));
  });

  it("uses native 2.6 sizes, 2.7 ratios and 3.0 reference images", async () => {
    const ok = { output: { task_id: "task-2" } };
    respond(ok, ok, ok);
    await driver.submit({ ...input("wan2.6-t2v"), resolution: "1080p" });
    expect(body().parameters).toEqual({ duration: 5, prompt_extend: false, size: "1080*1920" });
    await driver.submit(input("wan2.7-t2v"));
    expect(body(1).parameters).toEqual({ duration: 5, resolution: "720P", prompt_extend: false, ratio: "9:16" });
    const request = input("wan3.0-video", [first, last]);
    await driver.submit(request);
    expect(body(2).input.media).toEqual([{ type: "reference_image", url: first }, { type: "reference_image", url: last }]);
    expect(body(2).parameters.audio).toBe(true);
    request.request.referenceImages = [{ url: first, role: "first_frame" }, { url: last, role: "reference_image" }];
    await expect(driver.submit(request)).rejects.toThrow("不能同时使用");
    expect(upstream).toHaveBeenCalledTimes(3);
  });

  it.each([
    ["720p", "full", "0.3"], ["720p", "none", "0.15"], ["1080p", "full", "0.5"], ["1080p", "none", "0.25"],
  ] as const)("matches Flash audio and pricing at %s with %s", async (resolution, audioMode, price) => {
    const request = input("wan2.6-i2v-flash", [first]);
    request.request.audioMode = audioMode;
    respond({ output: { task_id: "flash-1" } });
    await driver.submit({ ...request, resolution });
    expect(body().input.img_url).toEqual(first);
    expect(body().parameters.audio).toBe(audioMode === "full");
    const schemes = Object.entries(request.definition.price!.prices).map(([specKey, rate]) => ({ specKey, rate }));
    expect(selectPriceSpec(schemes, { resolution, audioMode })?.rate).toBe(price);
  });
});

describe("混元 TokenHub", () => {
  const driver = cloudDrivers["hunyuan-video"];
  it("sends ratios only for text and distinguishes image data from URLs", async () => {
    const request = input("hy-video-v1.5");
    const ok = { task_id: "WandVideo-1" };
    respond(ok, ok, ok, { status: "queued" }, { status: "succeeded", videos: [{ url }] });
    await expect(driver.submit(request)).resolves.toEqual({ taskId: "WandVideo-1" });
    expect(upstream.mock.calls[0][0]).toBe("https://tokenhub.tencentmaas.com/v1/wand/hunyuan-video/generation");
    expect(body()).toEqual({ model: request.model, duration: 5, prompt: "镜头推进", aspect_ratio: "9:16", resolution: "720p" });
    await driver.submit({ ...request, images: [last] });
    expect(body(1)).toMatchObject({ image_url: last });
    expect(body(1)).not.toHaveProperty("aspect_ratio");
    await driver.submit({ ...request, images: ["data:image/jpg;base64,aW1n"] });
    expect(body(2).image).toBe("data:image/jpeg;base64,aW1n");
    await expect(driver.poll!(request, "WandVideo-1")).resolves.toEqual({ pending: true });
    await expect(driver.poll!(request, "WandVideo-1")).resolves.toEqual({ url });
    expect(upstream.mock.calls[4][0]).toBe(request.baseUrl + "/wand/hunyuan-video/tasks/WandVideo-1");
  });
});

describe("即梦火山引擎 CV", () => {
  const driver = cloudDrivers["jimeng-video"];
  it("signs the exact POST bytes and independently signs the result query", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-03-01T10:20:30.000Z"));
    const request = { ...input("jimeng_ti2v_v30_pro", [first]), seconds: 10 };
    respond({ code: 10000, data: { task_id: "7392616336519610409" } },
      { code: 10000, data: { status: "in_queue" } }, { code: 10000, data: { status: "done", video_url: url } });
    await expect(driver.submit(request)).resolves.toEqual({ taskId: "7392616336519610409" });
    expect(upstream.mock.calls[0][0]).toBe("https://visual.volcengineapi.com/?Action=CVSync2AsyncSubmitTask&Version=2022-08-31");
    expect(body()).toEqual({ req_key: request.model, prompt: "镜头推进", frames: 241, binary_data_base64: ["aW1n"] });
    const headers = new Headers(upstream.mock.calls[0][1]?.headers);
    expect(headers.get("X-Date")).toBe("20260301T102030Z");
    expect(headers.get("Authorization")).toBe("HMAC-SHA256 Credential=AKLTtest/20260301/cn-north-1/cv/request, SignedHeaders=host;x-date, Signature=101fab59fa980d67342e0b61c2340a0d1182c7247636da89bfd9c0e599f6e115");
    expect(JSON.stringify(upstream.mock.calls)).not.toContain("fixture-secret");
    await expect(driver.poll!(request, "7392616336519610409")).resolves.toEqual({ pending: true });
    expect(upstream.mock.calls[1][0]).toContain("Action=CVSync2AsyncGetResult");
    expect(body(1)).toEqual({ req_key: request.model, task_id: "7392616336519610409" });
    expect(new Headers(upstream.mock.calls[1][1]?.headers).get("Authorization")).not.toBe(headers.get("Authorization"));
    await expect(driver.poll!(request, "7392616336519610409")).resolves.toEqual({ url });
  });

  it("uses 121 frames for 5 seconds and rejects invalid credentials before sending", async () => {
    const request = input("jimeng_t2v_v30");
    await expect(driver.submit({ ...request, apiKey: "bad-secret" })).rejects.toThrow("AccessKeyId");
    await expect(driver.submit({ ...request, request: { prompt: "词".repeat(801) } })).rejects.toThrow("800");
    expect(upstream).not.toHaveBeenCalled();
    respond({ code: 10000, data: { task_id: "123" } });
    await driver.submit(request);
    expect(body()).toMatchObject({ aspect_ratio: "9:16", frames: 121 });
  });
});

it.each([
  ["wan2.7-t2v", { output: { task_status: "FAILED" } }],
  ["wan3.0-video", { output: { task_status: "UNKNOWN" } }],
  ["hy-video-v1.5", { status: "failed" }],
  ["jimeng_t2v_v30", { code: 10000, data: { status: "expired" } }],
  ["jimeng_ti2v_v30_pro", { code: 50500 }],
] as const)("stops on terminal %s responses without forwarding upstream messages", async (model, failure) => {
  const request = input(model);
  respond({ ...failure, message: "private diagnostics" });
  const poll = cloudDrivers[request.protocol].poll!;
  await expect(poll(request, "../invalid")).rejects.toThrow("编号无效");
  await expect(poll(request, "task-1")).rejects.toThrow(/失败|过期/);
  expect(upstream).toHaveBeenCalledOnce();
});
