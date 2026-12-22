import { randomUUID } from "node:crypto";
import { requireProviderBaseUrl } from "@/lib/server/provider-policy";
import type { GenerateProviderMediaInput, MediaProviderAdapter } from "../types";
import { waitForProviderPoll } from "../shared";
import { asiaDrivers } from "./asia";
import { cloudDrivers } from "./cloud";
import { westDrivers } from "./west";
import { grokVertexDrivers } from "./grok-vertex";
import { assertOfficialVideoUrl } from "./download";
import { officialEndpointValid, officialKeyValid } from "./catalog";
import { videoParameters } from "./parameters";
import type { VideoDriver, VideoInput } from "./runtime";

const drivers: Record<string, VideoDriver> = { ...asiaDrivers, ...cloudDrivers, ...westDrivers, ...grokVertexDrivers };

function rejectCredential(value: string, key: string) {
  if (value.includes("[redacted]") || key.split(":").some(part =>
    part && (value.includes(part) || value.includes(encodeURIComponent(part)))))
    throw new Error("视频服务返回了无效的凭据引用");
}

async function execute(input: GenerateProviderMediaInput, resumeId?: string) {
  input.signal?.throwIfAborted();
  const baseUrl = requireProviderBaseUrl(input.baseUrl);
  const driver = drivers[input.protocol];
  if (input.kind !== "video" || !driver || !officialEndpointValid(input.protocol, baseUrl) ||
      !officialKeyValid(input.protocol, input.apiKey)) throw new Error("请检查官方视频协议、地址和凭据格式");
  const params = videoParameters(input.protocol, input.model, input.request);
  // Stored references are already resolved to data URLs by the worker. Never fetch arbitrary local URLs.
  const images = resumeId !== undefined ? [] : (input.request.referenceImages ?? []).map(({ url }) => {
    if (!/^data:image\/(?:png|webp|jpe?g);base64,[a-zA-Z0-9+/]+=*$/i.test(url)) {
      if (!url.startsWith("https://")) throw new Error("请使用站内图片或公开 HTTPS 图片地址");
      assertOfficialVideoUrl(url);
    }
    return url;
  });
  const context: VideoInput = { ...input, ...params, baseUrl, images };
  const submitted = resumeId === undefined ? await driver.submit(context) : { taskId: resumeId };
  const taskId = "taskId" in submitted ? submitted.taskId : undefined;
  let url = "url" in submitted ? submitted.url : undefined;
  if (taskId) {
    rejectCredential(taskId, input.apiKey);
    const valid = input.protocol === "vertex-veo"
      ? /^projects\/[\w-]+\/locations\/us-central1\/publishers\/google\/models\/[\w.-]+\/operations\/[\w-]+$/.test(taskId)
      : /^(?:[a-z]+:)?[\w-]{1,200}$/.test(taskId);
    if (!valid || taskId.length > 512 || !driver.poll) throw new Error("视频任务编号无效或无法查询");
    if (resumeId === undefined) await input.onProviderTaskId?.(taskId);
    await input.onExecutionPhase?.("generating");
    for (let count = 0; count < 360; count++) {
      if (count || resumeId === undefined) await waitForProviderPoll(5_000, input.signal);
      input.signal?.throwIfAborted();
      const step = await driver.poll(context, taskId);
      if ("url" in step) { url = step.url; break; }
      if (!("pending" in step)) throw new Error("视频任务状态无效");
    }
    if (!url) throw new Error("视频生成超时");
  }
  if (!url) throw new Error("视频服务未返回任务编号或成片");
  if (!url.startsWith("data:")) rejectCredential(url, input.apiKey);
  assertOfficialVideoUrl(url);
  return [{
    id: "video-" + randomUUID(), kind: "video" as const, url, mimeType: "video/mp4",
    durationSeconds: params.seconds,
    metadata: { protocol: input.protocol, model: input.model, providerTaskId: taskId, resolution: params.resolution },
  }];
}

export const officialVideoAdapter: MediaProviderAdapter = {
  generate: input => execute(input),
  resume: (input, taskId) => execute(input, taskId),
};
