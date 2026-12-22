import { createHash, createHmac } from "node:crypto";
import { videoJson, type VideoDriver, type VideoInput, type VideoStep } from "./runtime";

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function taskId(value: unknown) {
  if (typeof value !== "string" || !/^[a-zA-Z0-9_-]{1,200}$/.test(value)) throw new Error("视频任务编号无效");
  return value;
}

function prompt(input: VideoInput, limit?: number) {
  const value = input.request.prompt?.trim();
  if (!value && !input.images.length) throw new Error("文生视频需要提示词");
  if (limit && value && Array.from(value).length > limit) {
    throw new Error(input.definition.name + " 提示词不能超过 " + limit + " 字");
  }
  return value;
}

function completed(url: unknown, service: string): VideoStep {
  if (typeof url !== "string" || !url.trim()) throw new Error(service + "未返回视频地址");
  return { url };
}

function bearer(input: VideoInput) {
  return { Authorization: "Bearer " + input.apiKey, "Content-Type": "application/json" };
}

function jpegOrPng(image: string, limitMB: number) {
  if (!/^data:image\/(?:jpe?g|png);base64,/i.test(image)) throw new Error("首帧请使用 JPEG 或 PNG 图片");
  const data = image.slice(image.indexOf(",") + 1);
  if (Buffer.byteLength(data, "base64") > limitMB * 1024 * 1024) {
    throw new Error("首帧图片不能超过 " + limitMB + " MB");
  }
  return data;
}

const hunyuan: VideoDriver = {
  async submit(input) {
    const [image] = input.images;
    const payload: Record<string, unknown> = {
      model: input.model, prompt: prompt(input), resolution: input.resolution, duration: input.seconds, seed: input.request.seed,
    };
    if (image?.startsWith("data:")) {
      jpegOrPng(image, 10);
      payload.image = image.replace(/^data:image\/jpg;/i, "data:image/jpeg;");
    } else if (image) payload.image_url = image;
    else payload.aspect_ratio = input.ratio;
    const result = await videoJson(input, "wand/hunyuan-video/generation", {
      method: "POST", headers: bearer(input), body: JSON.stringify(payload),
    });
    if (result.status === "failed" || result.error) throw new Error("混元视频任务提交失败");
    return { taskId: taskId(result.task_id) };
  },
  async poll(input, id) {
    const result = await videoJson(input, "wand/hunyuan-video/tasks/" + taskId(id), {
      method: "GET", headers: bearer(input),
    });
    if (result.status === "queued" || result.status === "running") return { pending: true };
    if (result.status !== "succeeded") throw new Error("混元视频生成失败");
    return completed(Array.isArray(result.videos) ? record(result.videos[0]).url : undefined, "混元");
  },
};

const wan26Sizes: Record<string, Record<string, string>> = {
  "720p": { "16:9": "1280*720", "9:16": "720*1280", "1:1": "960*960", "4:3": "1088*832", "3:4": "832*1088" },
  "1080p": { "16:9": "1920*1080", "9:16": "1080*1920", "1:1": "1440*1440", "4:3": "1632*1248", "3:4": "1248*1632" },
};

function wanMedia(input: VideoInput) {
  const roles = input.request.referenceImages;
  const media = input.images.map((url, index) => ({
    type: roles?.[index]?.role ?? "reference_image", url,
  }));
  if (input.model === "wan3.0-video" && media.every(item => item.type === "reference_image")) return media;
  if (input.model === "wan3.0-video" && media.some(item => item.type === "reference_image")) {
    throw new Error("万相 3.0 的参考图与首尾帧不能同时使用");
  }
  if (media.length > 2 || media[0].type === "last_frame" || media[1]?.type === "first_frame") {
    throw new Error("万相图生视频需要一张首帧和可选的一张尾帧");
  }
  return media.map(({ url }, index) => ({ type: index ? "last_frame" : "first_frame", url }));
}

function wanBody(input: VideoInput) {
  const { model, seconds, ratio, resolution, images, request } = input;
  const limit = model === "wan3.0-video" ? 20000 : model.startsWith("wan2.7-") ? 5000 : 1500;
  const source: Record<string, unknown> = { prompt: prompt(input, limit) };
  const parameters: Record<string, unknown> = { duration: seconds, prompt_extend: false, seed: request.seed };
  if (model === "wan2.6-t2v") {
    const size = wan26Sizes[resolution]?.[ratio];
    if (!size) throw new Error("万相 2.6 不支持此分辨率与画幅组合");
    parameters.size = size;
  } else {
    parameters.resolution = resolution.toUpperCase();
    if (!images.length || model === "wan3.0-video") parameters.ratio = ratio;
    if (model.startsWith("wan2.6-i2v")) source.img_url = images[0];
    else if (images.length) source.media = wanMedia(input);
    if (input.definition.audioControl) parameters.audio = request.audioMode !== "none";
  }
  return { model, input: source, parameters };
}

const wan: VideoDriver = {
  async submit(input) {
    const result = await videoJson(input, "services/aigc/video-generation/video-synthesis", {
      method: "POST",
      headers: { ...bearer(input), "X-DashScope-Async": "enable" },
      body: JSON.stringify(wanBody(input)),
    });
    const output = record(result.output);
    if (result.code || output.task_status === "FAILED") throw new Error("万相视频任务提交失败");
    return { taskId: taskId(output.task_id) };
  },
  async poll(input, id) {
    const result = await videoJson(input, "tasks/" + taskId(id), {
      method: "GET", headers: bearer(input),
    });
    const output = record(result.output);
    if (output.task_status === "PENDING" || output.task_status === "RUNNING") return { pending: true };
    if (output.task_status === "UNKNOWN") throw new Error("万相视频任务不存在或已过期");
    if (output.task_status !== "SUCCEEDED") throw new Error("万相视频生成失败");
    return completed(output.video_url, "万相");
  },
};

function sha256(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

// Volcengine CV signs the exact query and UTF-8 payload for each POST, including polls.
function jimengHeaders(input: VideoInput, query: string, body: string) {
  const keys = /^([a-zA-Z0-9_=-]{1,256}):([^\s:]+)$/.exec(input.apiKey);
  if (!keys) throw new Error("即梦密钥格式应为 AccessKeyId:SecretAccessKey");
  const [, accessKey, secret] = keys;
  const date = new Date().toISOString().replace(/[:-]|\.\d{3}/g, "");
  const scope = [date.slice(0, 8), "cn-north-1", "cv", "request"];
  const host = new URL(input.baseUrl).host;
  const canonical = ["POST", "/", query, "host:" + host + "\nx-date:" + date + "\n", "host;x-date", sha256(body)].join("\n");
  const toSign = ["HMAC-SHA256", date, scope.join("/"), sha256(canonical)].join("\n");
  let key: Buffer = Buffer.from(secret);
  for (const part of scope) key = createHmac("sha256", key).update(part).digest();
  const signature = createHmac("sha256", key).update(toSign).digest("hex");
  return {
    "Content-Type": "application/json",
    "X-Date": date,
    Authorization: "HMAC-SHA256 Credential=" + accessKey + "/" + scope.join("/") +
      ", SignedHeaders=host;x-date, Signature=" + signature,
  };
}

async function jimengRequest(input: VideoInput, action: "SubmitTask" | "GetResult", payload: Record<string, unknown>) {
  const query = "Action=CVSync2Async" + action + "&Version=2022-08-31";
  const body = JSON.stringify({ req_key: input.model, ...payload });
  const result = await videoJson(input, "?" + query, {
    method: "POST", headers: jimengHeaders(input, query, body), body,
  });
  if (result.code !== 10000) throw new Error("即梦视频请求失败，请检查账号权限及任务参数");
  return record(result.data);
}

const jimeng: VideoDriver = {
  async submit(input) {
    const [image] = input.images;
    const payload: Record<string, unknown> = { prompt: prompt(input, 800), frames: input.seconds * 24 + 1, seed: input.request.seed };
    if (!image) payload.aspect_ratio = input.ratio;
    else if (image.startsWith("data:")) payload.binary_data_base64 = [jpegOrPng(image, 4.7)];
    else payload.image_urls = [image];
    const data = await jimengRequest(input, "SubmitTask", payload);
    return { taskId: taskId(data.task_id) };
  },
  async poll(input, id) {
    const data = await jimengRequest(input, "GetResult", { task_id: taskId(id) });
    if (data.status === "in_queue" || data.status === "generating") return { pending: true };
    if (data.status !== "done") throw new Error("即梦视频任务失败或已过期");
    return completed(data.video_url, "即梦");
  },
};

export const cloudDrivers: Record<string, VideoDriver> = {
  "wan-video": wan,
  "hunyuan-video": hunyuan,
  "jimeng-video": jimeng,
};
