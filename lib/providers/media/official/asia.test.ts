import { createHmac } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { asiaDrivers } from "./asia";
import { asiaServices } from "./asia-models";
import type { VideoInput } from "./runtime";

const key = "test-api-credential";
const frame = "data:image/png;base64,YWJj";
const image = "https://assets.example.com/frame.png";
const url = "https://cdn.example.com/video.mp4";

function setup(model: string, results: unknown[], images: string[] = []) {
  const service = asiaServices.find(item => item.models.some(m => m.id === model))!;
  const definition = service.models.find(m => m.id === model)!;
  const input: VideoInput = {
    protocol: service.protocol as VideoInput["protocol"], providerKey: service.protocol, apiKey: key,
    baseUrl: service.baseUrl, kind: "video", model, definition, request: { prompt: "镜头向前推进" },
    images, resolution: definition.resolutions[0], seconds: definition.durations[0], ratio: "9:16",
  };
  const fetchMock = vi.fn<typeof fetch>();
  results.forEach(result => fetchMock.mockResolvedValueOnce(Response.json(result)));
  vi.stubGlobal("fetch", fetchMock);
  const driver = asiaDrivers[service.protocol];
  const call = (index: number) => {
    const [address, init] = fetchMock.mock.calls[index];
    expect(init?.redirect).toBe("error");
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : init?.body;
    return { path: String(address).slice(service.baseUrl.length), headers: new Headers(init?.headers), body, method: init?.method };
  };
  return { input, submit: () => driver.submit(input), poll: (id: string) => driver.poll!(input, id), call, fetchMock };
}

afterEach(() => vi.unstubAllGlobals());

describe("可灵官方视频", () => {
  it("为旧版密钥对签名，首尾帧去掉 data 前缀，按持久化的任务类型恢复查询", async () => {
    const { input, submit, poll, call } = setup("kling-v3", [
      { code: 0, data: { task_id: "301" } }, { code: 0, data: { task_status: "processing" } },
      { code: 0, data: { task_status: "succeed", task_result: { videos: [{ url }] } } },
    ], [frame, image]);
    input.apiKey = "access:secret";
    input.request.audioMode = "none";
    expect(await submit()).toEqual({ taskId: "i:301" });
    const { headers, body, path } = call(0);
    expect(path).toBe("/v1/videos/image2video");
    const [header, payload, signature] = headers.get("authorization")!.slice(7).split(".");
    expect(JSON.parse(Buffer.from(payload, "base64url").toString())).toMatchObject({ iss: "access", nbf: expect.any(Number), exp: expect.any(Number) });
    expect(signature).toBe(createHmac("sha256", "secret").update(header + "." + payload).digest("base64url"));
    expect(body).toMatchObject({ model_name: "kling-v3", image: "YWJj", image_tail: image, duration: "5", sound: "off", mode: "std" });
    input.images = [];
    expect(await poll("i:301")).toEqual({ pending: true });
    expect(call(1)).toMatchObject({ path: "/v1/videos/image2video/301", method: "GET" });
    expect(await poll("i:301")).toEqual({ url });
  });

  it("支持单 API Key，限制拼接路径与不兼容的声音规格", async () => {
    const { input, submit, poll, call, fetchMock } = setup("kling-v2-6", [{ code: 0, data: { task_id: "a" } }]);
    expect(await submit()).toEqual({ taskId: "t:a" });
    expect(call(0).headers.get("authorization")).toBe("Bearer " + key);
    expect(call(0)).toMatchObject({ path: "/v1/videos/text2video", body: { mode: "pro", aspect_ratio: "9:16", sound: "on" } });
    await expect(poll("t:../other")).rejects.toThrow("编号");
    input.resolution = "720p";
    await expect(submit()).rejects.toThrow("1080p");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("MiniMax 官方视频", () => {
  it("H3 使用新版 content 和任务查询", async () => {
    const { submit, call, poll } = setup("MiniMax-H3", [
      { task_id: "119" }, { task: { status: "queued" } }, { task: { status: "succeeded", content: { url } } },
    ], [frame, image]);
    expect(await submit()).toEqual({ taskId: "119" });
    expect(call(0).headers.get("authorization")).toBe("Bearer " + key);
    expect(call(0)).toMatchObject({ path: "/v2/video_generation", body: {
      model: "MiniMax-H3", ratio: "adaptive", duration: 5, generate_audio: true, resolution: "768P",
      content: [{ type: "text" }, { image_url: { url: frame }, role: "first_frame" }, { image_url: { url: image }, role: "last_frame" }],
    } });
    expect(await poll("119")).toEqual({ pending: true });
    expect(call(1).path).toBe("/v2/query/video_generation/119");
    expect(await poll("119")).toEqual({ url });
  });

  it("海螺旧版先查任务再取下载链接，保留按条计价", async () => {
    const { submit, call, input, poll } = setup("MiniMax-Hailuo-2.3-Fast", [
      { task_id: "901", base_resp: { status_code: 0 } }, { status: "Processing" },
      { status: "Success", file_id: "991" }, { file: { download_url: url } },
    ], [frame]);
    expect(input.definition.price).toMatchObject({ unit: "request", prices: { "duration=10": "2.25", "duration=6&resolution=1080p": "2.31" } });
    expect(input.definition.durationsByResolution?.["1080p"]).toEqual([6]);
    expect(await submit()).toEqual({ taskId: "901" });
    expect(call(0)).toMatchObject({ path: "/v1/video_generation", body: { duration: 6, first_frame_image: frame } });
    expect(await poll("901")).toEqual({ pending: true });
    expect(call(1).path).toBe("/v1/query/video_generation?task_id=901");
    expect(await poll("901")).toEqual({ url });
    expect(call(3).path).toBe("/v1/files/retrieve?file_id=991");
  });
});

describe("Vidu 官方视频", () => {
  it.each([
    { images: [], endpoint: "text2video" }, { images: [frame], endpoint: "img2video" },
    { images: [frame, image], endpoint: "start-end2video" },
  ])("按帧数选择 $endpoint", async ({ images, endpoint }) => {
    const { input, submit, call, poll } = setup("viduq3-turbo", [
      { task_id: "55", state: "created" }, { state: "queueing" }, { state: "success", creations: [{ url }] },
    ], images);
    expect(input.definition.price?.prices.default).toBe("0.375");
    expect(await submit()).toEqual({ taskId: "55" });
    expect(call(0).headers.get("authorization")).toBe("Token " + key);
    expect(call(0)).toMatchObject({ path: "/ent/v2/" + endpoint, body: { model: "viduq3-turbo", audio: true } });
    expect(call(0).body).toMatchObject(images.length ? { images } : { aspect_ratio: "9:16" });
    expect(await poll("55")).toEqual({ pending: true });
    expect(call(1).path).toBe("/ent/v2/tasks/55/creations");
    expect(await poll("55")).toEqual({ url });
  });
});

describe("PixVerse 官方视频", () => {
  it("上传本地参考图后用图片编号提交，每个请求独立追踪", async () => {
    const { submit, input, poll, call } = setup("pixverse-v6-max", [
      { ErrCode: 0, Resp: { img_id: 67 } }, { ErrCode: 0, Resp: { video_id: 78 } },
      { ErrCode: 0, Resp: { status: 5 } }, { ErrCode: 0, Resp: { status: 1, url } },
    ], [frame]);
    input.request.audioMode = "none";
    expect(await submit()).toEqual({ taskId: "78" });
    expect(call(0).path).toBe("/openapi/v2/image/upload");
    expect(call(0).headers.has("Content-Type")).toBe(false);
    expect(await call(0).body.get("image").text()).toBe("abc");
    expect(call(1)).toMatchObject({ path: "/openapi/v2/video/img/generate", body: { img_id: 67, model: "v6-max", generate_audio_switch: false } });
    expect(call(1).body).not.toHaveProperty("aspect_ratio");
    expect(await poll("78")).toEqual({ pending: true });
    expect(call(2).path).toBe("/openapi/v2/video/result/78");
    expect(await poll("78")).toEqual({ url });
    const headers = [0, 1, 2, 3].map(index => call(index).headers);
    expect(headers.every(item => item.get("API-KEY") === key)).toBe(true);
    expect(new Set(headers.map(item => item.get("Ai-trace-id"))).size).toBe(4);
  });

  it("公网图片直接引用，不重复上传", async () => {
    const { submit, call } = setup("pixverse-v7", [{ ErrCode: 0, Resp: { video_id: 81 } }], [image]);
    await submit();
    expect(call(0).body).toMatchObject({ img_url: image, quality: "720p", model: "v7" });
  });
});

it.each([
  ["kling-v3", "t:1", { code: 0, data: { task_status: "failed" } }],
  ["MiniMax-H3", "1", { task: { status: "cancelled" } }],
  ["MiniMax-Hailuo-02", "1", { base_resp: { status_code: 1002, status_msg: key } }],
  ["viduq3-pro", "1", { state: "failed" }],
  ["pixverse-v6", "1", { ErrCode: 0, Resp: { status: 7 } }],
  ["pixverse-v7", "1", { ErrCode: 101, ErrMsg: key }],
] as const)("失败或取消时停止轮询且不透传服务商错误 %s", async (model, taskId, result) => {
  const { poll } = setup(model, [result]);
  await expect(poll(taskId)).rejects.toThrow(/可灵|海螺|MiniMax|Vidu|PixVerse/);
});
