import { createHmac, randomUUID } from "node:crypto";
import { videoJson, type VideoDriver, type VideoInput, type VideoStep } from "./runtime";

type Dict = Record<string, unknown>;

function record(value: unknown): Dict {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("视频服务响应缺少数据");
  return value as Dict;
}

function identifier(value: unknown) {
  if (typeof value === "number" && Number.isSafeInteger(value) && value > 0) return String(value);
  if (typeof value === "string" && /^[\w-]{1,160}$/.test(value)) return value;
  throw new Error("视频服务返回的任务或文件编号无效");
}

function completed(url: unknown): VideoStep {
  if (typeof url !== "string" || !url.startsWith("https://")) throw new Error("视频服务未返回有效的下载地址");
  return { url };
}

function firstUrl(items: unknown) {
  return completed(record(Array.isArray(items) && items[0]).url);
}

function post(input: VideoInput, path: string, headers: Record<string, string>, data: Dict) {
  return videoJson(input, path, {
    method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify(data),
  });
}

function klingHeaders(key: string) {
  if (!key.includes(":")) return { Authorization: "Bearer " + key };
  const [access, secret, extra] = key.split(":");
  if (!access || !secret || extra !== undefined) throw new Error("请填写可灵 API Key 或 AccessKey:SecretKey");
  const now = Math.floor(Date.now() / 1000);
  const encode = (value: Dict) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const token = encode({ alg: "HS256", typ: "JWT" }) + "." + encode({ iss: access, exp: now + 1800, nbf: now - 5 });
  const signature = createHmac("sha256", secret).update(token).digest("base64url");
  return { Authorization: "Bearer " + token + "." + signature };
}

function klingData(response: Dict) {
  if (response.code !== 0) throw new Error("可灵拒绝了视频请求");
  const data = record(response.data);
  if (data.task_status === "failed") throw new Error("可灵视频生成失败");
  return data;
}

const klingPaths = { t: "/v1/videos/text2video", i: "/v1/videos/image2video" };
const kling: VideoDriver = {
  async submit(input) {
    const { images, request, seconds, resolution, definition } = input;
    const mode = resolution === "720p" ? "std" : resolution === "1080p" ? "pro" : "4k";
    const sound = request.audioMode !== "none";
    if (definition.id === "kling-v2-6" && mode === "std" && (sound || images.length > 1))
      throw new Error("可灵 2.6 的有声或首尾帧视频需要 1080p");
    const kind = images.length ? "i" : "t";
    const [image, tail] = images.map(value => value.replace(/^data:image\/[\w.+-]+;base64,/i, ""));
    const response = await post(input, klingPaths[kind], klingHeaders(input.apiKey), {
      model_name: definition.id, prompt: request.prompt, mode, sound: sound ? "on" : "off", duration: String(seconds),
      ...(image ? { image, image_tail: tail } : { aspect_ratio: input.ratio }),
    });
    // The two Kling endpoints have different result paths. Keep the path choice across worker restarts.
    return { taskId: kind + ":" + identifier(klingData(response).task_id) };
  },
  async poll(input, taskId) {
    const [kind, id, extra] = taskId.split(":");
    if ((kind !== "t" && kind !== "i") || extra !== undefined) throw new Error("可灵视频任务编号无效");
    const path = klingPaths[kind] + "/" + identifier(id);
    const data = klingData(await videoJson(input, path, { method: "GET", headers: klingHeaders(input.apiKey) }));
    if (data.task_status === "succeed") return firstUrl(record(data.task_result).videos);
    if (data.task_status === "submitted" || data.task_status === "processing") return { pending: true };
    throw new Error("可灵视频任务状态无效");
  },
};

function miniData(response: Dict) {
  if (response.base_resp && record(response.base_resp).status_code !== 0) throw new Error("海螺拒绝了视频请求");
  return response;
}

const minimax: VideoDriver = {
  async submit(input) {
    const { definition, images, request, seconds, ratio } = input;
    const headers = { Authorization: "Bearer " + input.apiKey };
    const settings = { model: definition.id, resolution: input.resolution.toUpperCase(), duration: seconds };
    if (definition.id.startsWith("MiniMax-H3")) {
      const content = [
        { type: "text", text: request.prompt },
        ...images.map((url, index) => ({
          type: "image_url", image_url: { url }, role: index === 0 ? "first_frame" : "last_frame",
        })),
      ];
      const response = await post(input, "/v2/video_generation", headers, {
        ...settings, content, ratio: images.length ? "adaptive" : ratio, generate_audio: request.audioMode !== "none",
      });
      return { taskId: identifier(miniData(response).task_id) };
    }
    if (input.resolution === "512p" && !images.length) throw new Error("海螺 512p 需要首帧图片");
    const response = await post(input, "/v1/video_generation", headers, {
      ...settings, prompt: request.prompt, first_frame_image: images[0],
    });
    return { taskId: identifier(miniData(response).task_id) };
  },
  async poll(input, taskId) {
    const init = { method: "GET", headers: { Authorization: "Bearer " + input.apiKey } };
    const id = identifier(taskId);
    if (input.definition.id.startsWith("MiniMax-H3")) {
      const response = miniData(await videoJson(input, "/v2/query/video_generation/" + id, init));
      const task = record(response.task ?? response);
      if (task.status === "queued" || task.status === "running") return { pending: true };
      if (task.status === "succeeded") return completed(record(task.content).url);
      throw new Error("MiniMax H3 视频生成失败或任务状态无效");
    }
    const result = miniData(await videoJson(input, "/v1/query/video_generation?task_id=" + id, init));
    if (["Preparing", "Queueing", "Processing"].includes(String(result.status))) return { pending: true };
    if (result.status !== "Success") throw new Error("海螺视频生成失败或任务状态无效");
    const file = miniData(await videoJson(input, "/v1/files/retrieve?file_id=" + identifier(result.file_id), init));
    return completed(record(file.file).download_url);
  },
};

const vidu: VideoDriver = {
  async submit(input) {
    const { images, request } = input;
    const path = ["/ent/v2/text2video", "/ent/v2/img2video", "/ent/v2/start-end2video"][images.length];
    const result = await post(input, path, { Authorization: "Token " + input.apiKey }, {
      model: input.definition.id, prompt: request.prompt, resolution: input.resolution, duration: input.seconds,
      audio: request.audioMode !== "none", ...(images.length ? { images } : { aspect_ratio: input.ratio }),
    });
    if (result.state === "failed") throw new Error("Vidu 视频提交失败");
    return { taskId: identifier(result.task_id) };
  },
  async poll(input, taskId) {
    const result = await videoJson(input, "/ent/v2/tasks/" + identifier(taskId) + "/creations", {
      method: "GET", headers: { Authorization: "Token " + input.apiKey },
    });
    if (["created", "queueing", "processing"].includes(String(result.state))) return { pending: true };
    if (result.state === "success") return firstUrl(result.creations);
    throw new Error("Vidu 视频生成失败或任务状态无效");
  },
};

function pixHeaders(input: VideoInput) {
  return { "API-KEY": input.apiKey, "Ai-trace-id": randomUUID() };
}

function pixData(response: Dict) {
  if (response.ErrCode !== 0) throw new Error("PixVerse 拒绝了视频请求");
  return record(response.Resp);
}

async function pixImage(input: VideoInput, image: string) {
  if (image.startsWith("https://")) {
    if (new URL(image).port || Buffer.byteLength(image) > 2048) throw new Error("PixVerse 图片需要标准 HTTPS 端口且地址不超过 2048 字节");
    return { img_url: image };
  }
  const match = /^data:image\/(png|webp|jpe?g);base64,/i.exec(image);
  if (!match) throw new Error("PixVerse 需要 PNG、WebP 或 JPEG 图片");
  const type = match[1].toLowerCase().replace(/^jpg$/, "jpeg");
  const bytes = Buffer.from(image.slice(match[0].length), "base64");
  if (!bytes.length || bytes.length > 20 * 1024 * 1024) throw new Error("PixVerse 图片不能为空或超过 20 MB");
  const form = new FormData();
  form.set("image", new Blob([bytes], { type: "image/" + type }), "frame." + type);
  const response = await videoJson(input, "/openapi/v2/image/upload", { method: "POST", headers: pixHeaders(input), body: form });
  const id = Number(identifier(pixData(response).img_id));
  if (!Number.isSafeInteger(id) || id < 1) throw new Error("PixVerse 上传图片编号无效");
  return { img_id: id };
}

const pixverse: VideoDriver = {
  async submit(input) {
    const image = input.images[0];
    const media = image ? await pixImage(input, image) : { aspect_ratio: input.ratio };
    const path = image ? "/openapi/v2/video/img/generate" : "/openapi/v2/video/text/generate";
    const response = await post(input, path, pixHeaders(input), {
      model: input.definition.id.replace(/^pixverse-/, ""), prompt: input.request.prompt, duration: input.seconds,
      quality: input.resolution, generate_audio_switch: input.request.audioMode !== "none", ...media,
    });
    return { taskId: identifier(pixData(response).video_id) };
  },
  async poll(input, taskId) {
    const result = pixData(await videoJson(input, "/openapi/v2/video/result/" + identifier(taskId), {
      method: "GET", headers: pixHeaders(input),
    }));
    if (result.status === 5) return { pending: true };
    if (result.status === 1) return completed(result.url);
    if (result.status === 7) throw new Error("PixVerse 视频未通过内容审核");
    throw new Error("PixVerse 视频生成失败或任务状态无效");
  },
};

export const asiaDrivers: Record<string, VideoDriver> = {
  "kling-video": kling, "minimax-video": minimax, "vidu-video": vidu, "pixverse-video": pixverse,
};
