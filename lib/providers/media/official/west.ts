import { fetchWithProviderRetry } from "@/lib/providers/http";
import { videoJson, type VideoDriver, type VideoInput, type VideoStep } from "./runtime";

function taskId(value: unknown) {
  if (typeof value !== "string" || !/^[a-zA-Z0-9_-]{1,200}$/.test(value)) {
    throw new Error("无效的视频任务标识");
  }
  return value;
}

function completed(value: unknown): VideoStep {
  if (typeof value !== "string" || !value.trim()) throw new Error("视频任务完成但缺少成片地址");
  return { url: value };
}

function prompt(input: VideoInput, limit: number) {
  const text = input.request.prompt?.trim();
  if (!text || text.length > limit) throw new Error(`${input.definition.name} 需要 1–${limit} 字符的提示词`);
  return text;
}

function call(input: VideoInput, path: string, body?: Record<string, unknown>) {
  const headers: Record<string, string> = input.protocol === "pika-video"
    ? { "X-API-Key": input.apiKey }
    : { Authorization: `Bearer ${input.apiKey}` };
  if (input.protocol === "runway-video") headers["X-Runway-Version"] = "2024-11-06";
  if (!body) return videoJson(input, path, { method: "GET", headers });
  if (input.mediaTaskId && path !== "uploads" && (input.protocol === "pika-video" || input.protocol === "ltx-video")) {
    headers["Idempotency-Key"] = input.mediaTaskId;
  }
  headers["Content-Type"] = "application/json";
  return videoJson(input, path, { method: "POST", headers, body: JSON.stringify(body) });
}

const runwayRatios: Record<string, string> = {
  "16:9": "1280:720", "9:16": "720:1280", "4:3": "1104:832",
  "3:4": "832:1104", "1:1": "960:960", "21:9": "1584:672",
};

const runway: VideoDriver = {
  async submit(input) {
    const [promptImage] = input.images;
    const data = await call(input, promptImage ? "image_to_video" : "text_to_video", {
      model: input.model, promptText: prompt(input, 1000), promptImage,
      duration: input.seconds, ratio: runwayRatios[input.ratio], seed: input.request.seed,
    });
    return { taskId: taskId(data.id) };
  },
  async poll(input, id) {
    const data = await call(input, `tasks/${taskId(id)}`);
    switch (data.status) {
      case "PENDING": case "THROTTLED": case "RUNNING": return { pending: true };
      case "SUCCEEDED": return completed(Array.isArray(data.output) ? data.output[0] : undefined);
      case "CANCELLED": case "FAILED": throw new Error("Runway 视频任务失败或取消");
      default: throw new Error("Runway 视频任务状态无效");
    }
  },
};

function imageRef(url: string) {
  if (!url.startsWith("data:")) return { url };
  const match = /^data:(image\/[a-z0-9.+-]+);base64,([a-z0-9+/]+=*)$/i.exec(url);
  if (!match) throw new Error("视频参考图片格式无效");
  return { media_type: match[1], data: match[2] };
}

const luma: VideoDriver = {
  async submit(input) {
    const frames = input.images.map(imageRef);
    // Ray rejects start_frame/end_frame on 10s requests. Guide frames use a 24 fps timeline.
    const anchors = input.seconds === 10 && frames.length
      ? { keyframes: frames, keyframe_indexes: frames.length === 1 ? [0] : [0, 240] }
      : { start_frame: frames[0], end_frame: frames[1] };
    const data = await call(input, "generations", {
      type: "video", model: input.model, prompt: prompt(input, 6000), aspect_ratio: input.ratio,
      video: { resolution: input.resolution, duration: `${input.seconds}s`, ...anchors },
    });
    return { taskId: taskId(data.id) };
  },
  async poll(input, id) {
    const data = await call(input, `generations/${taskId(id)}`);
    switch (data.state) {
      case "queued": case "processing": return { pending: true };
      case "completed": return completed(Array.isArray(data.output)
        ? data.output.find(item => item?.type === "video")?.url : undefined);
      case "failed": throw new Error("Luma 视频任务失败");
      default: throw new Error("Luma 视频任务状态无效");
    }
  },
};

function pikaUrl(value: unknown, host: string) {
  if (typeof value === "string" && URL.canParse(value)) {
    const url = new URL(value);
    if (!url.username && !url.password && url.origin === `https://${host}`) return url.href;
  }
  throw new Error("Pika 图片上传地址无效");
}

async function pikaImage(input: VideoInput, image: string) {
  const ref = imageRef(image);
  if (ref.url !== undefined) return ref.url;
  const bytes = Buffer.from(ref.data, "base64");
  const urls = await call(input, "uploads", { content_type: ref.media_type, size_bytes: bytes.length });
  const target = pikaUrl(urls.upload_url, "upload.r2.pika.art");
  const url = pikaUrl(urls.url, "cdn.pika.art");
  // The presigned upload must never receive the channel key.
  const response = await fetchWithProviderRetry(target, {
    method: "PUT", headers: { "Content-Type": ref.media_type }, body: bytes,
    signal: input.signal, redirect: "error", cache: "no-store",
  }, { baseUrl: "https://upload.r2.pika.art", maxAttempts: 1 }).catch(() => {
    input.signal?.throwIfAborted();
    throw new Error("Pika 参考图片上传失败");
  });
  if (!response.ok) throw new Error(`Pika 参考图片上传失败（${response.status}）`);
  return url;
}

const pika: VideoDriver = {
  async submit(input) {
    const images = await Promise.all(input.images.map(image => pikaImage(input, image)));
    const common = { resolution: input.resolution, prompt: input.request.prompt, seed: input.request.seed };
    const mode = images.length ? "image-to-video" : "text-to-video";
    const data = input.model === "pikaframes"
      ? await call(input, "pika/pikaframes/image-to-video", {
        ...common, images, transition_duration_s: input.seconds, loop: false,
      })
      : await call(input, `pika/pika-2.5/${mode}`, {
        ...common, duration_s: input.seconds, image: images[0], aspect_ratio: images.length ? undefined : input.ratio,
      });
    return { taskId: taskId(data.id) };
  },
  async poll(input, id) {
    const path = `jobs/${taskId(id)}`;
    const data = await call(input, path);
    switch (data.status) {
      case "queued": case "running": return { pending: true };
      case "completed": {
        const output = data.output as { video?: { url?: unknown } } | undefined;
        return completed(output?.video?.url ?? (await call(input, `${path}/content`)).url);
      }
      case "cancelled": case "failed": throw new Error("Pika 视频任务失败或取消");
      default: throw new Error("Pika 视频任务状态无效");
    }
  },
};

function ltxSize(input: VideoInput) {
  const [w, h] = input.ratio.split(":").map(Number);
  const shortSide = input.resolution === "4k" ? 2160 : Number.parseInt(input.resolution, 10);
  const scale = shortSide / Math.min(w, h);
  return `${w * scale}x${h * scale}`;
}

const ltx: VideoDriver = {
  async submit(input) {
    const [first, last] = input.images;
    const mode = first ? "image" : "text";
    const data = await call(input, `${mode}-to-video`, {
      model: input.model, prompt: prompt(input, 5000), resolution: ltxSize(input), duration: input.seconds,
      generate_audio: input.request.audioMode !== "none", image_uri: first, last_frame_uri: last,
    });
    // Status endpoints are mode-specific. A resumed job does not need to reload its input images.
    return { taskId: `${mode}:${taskId(data.id)}` };
  },
  async poll(input, id) {
    const parts = /^(image|text):([a-zA-Z0-9_-]{1,200})$/.exec(id);
    if (!parts) throw new Error("无效的 LTX 视频任务标识");
    const data = await call(input, `${parts[1]}-to-video/${parts[2]}`);
    switch (data.status) {
      case "pending": case "processing": return { pending: true };
      case "completed": return completed((data.result as { video_url?: unknown } | undefined)?.video_url);
      case "failed": throw new Error("LTX 视频任务失败");
      default: throw new Error("LTX 视频任务状态无效");
    }
  },
};

export const westDrivers: Record<string, VideoDriver> = {
  "runway-video": runway,
  "luma-video": luma,
  "pika-video": pika,
  "ltx-video": ltx,
};
