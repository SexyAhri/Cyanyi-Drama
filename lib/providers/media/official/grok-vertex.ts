import { videoJson, type VideoDriver, type VideoInput } from "./runtime";

function record(value: unknown) {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function call(input: VideoInput, path: string, body?: unknown) {
  return videoJson(input, path, {
    method: body ? "POST" : "GET",
    headers: { Authorization: "Bearer " + input.apiKey, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
}

const grok: VideoDriver = {
  async submit(input) {
    const { model, request, images, seconds, ratio, resolution } = input;
    const body: Record<string, unknown> = { model, prompt: request.prompt, duration: seconds, aspect_ratio: ratio, resolution };
    const paired = request.videoMode === "first-last" || request.referenceImages?.[1]?.role === "last_frame";
    if (paired) {
      body.image = { url: images[0] };
      body.last_frame = { url: images[1] };
    } else if (images.length > 1) {
      body.reference_images = images.map(url => ({ url }));
    } else if (images.length) body.image = { url: images[0] };
    const result = await call(input, "videos/generations", body);
    if (typeof result.request_id !== "string") throw new Error("Grok 视频任务缺少编号");
    return { taskId: result.request_id };
  },
  async poll(input, id) {
    const result = await call(input, "videos/" + encodeURIComponent(id));
    if (result.status === "pending" || result.status === "processing") return { pending: true };
    const video = record(result.video);
    if (video.respect_moderation === false || result.respect_moderation === false) throw new Error("Grok 视频未通过审核");
    if (result.status !== "done" || typeof video.url !== "string") throw new Error("Grok 视频生成失败或结果已过期");
    return { url: video.url };
  },
};

function vertexImage(data: string) {
  const match = /^data:(image\/(?:png|jpeg|webp));base64,([\w+/]+=*)$/.exec(data);
  if (!match) throw new Error("Veo 需要上传 PNG、JPEG 或 WebP 素材，请先保存为站内图片");
  return { mimeType: match[1], bytesBase64Encoded: match[2] };
}

const vertex: VideoDriver = {
  async submit(input) {
    const { images, request, seconds, resolution, ratio } = input;
    const instance = {
      prompt: request.prompt,
      ...(images[0] ? { image: vertexImage(images[0]) } : {}),
      ...(images[1] ? { lastFrame: vertexImage(images[1]) } : {}),
    };
    const result = await call(input, "models/" + input.model + ":predictLongRunning", {
      instances: [instance], parameters: {
        aspectRatio: ratio, durationSeconds: seconds, sampleCount: 1, resolution,
        generateAudio: request.audioMode !== "none", seed: request.seed,
      },
    });
    if (typeof result.name !== "string" || !/^projects\/[\w-]+\/locations\/us-central1\/publishers\/google\/models\/[\w.-]+\/operations\/[\w-]+$/.test(result.name))
      throw new Error("Veo 未返回操作编号");
    return { taskId: result.name };
  },
  async poll(input, id) {
    if (!id.includes("/models/" + input.model + "/operations/")) throw new Error("Veo 任务与模型不匹配");
    const result = await call(input, "models/" + input.model + ":fetchPredictOperation", { operationName: id });
    if (result.error) throw new Error("Veo 生成失败");
    if (!result.done && (result.name === id || result.done === false)) return { pending: true };
    const response = record(result.response);
    const video = record(Array.isArray(response.videos) ? response.videos[0] : undefined);
    if (result.done !== true || typeof video.bytesBase64Encoded !== "string" || !video.bytesBase64Encoded)
      throw new Error("Veo 未返回可用视频，请检查内容审核结果");
    return { url: "data:video/mp4;base64," + video.bytesBase64Encoded };
  },
};

export const grokVertexDrivers = { "grok-video": grok, "vertex-veo": vertex };
