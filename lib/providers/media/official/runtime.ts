import { fetchWithProviderRetry } from "@/lib/providers/http";
import { providerFailureSummary } from "@/lib/providers/provider-response";
import type { GenerateProviderMediaInput } from "../types";
import type { VideoModel } from "./contract";

export type VideoStep = { taskId: string } | { url: string } | { pending: true };
export type VideoDriver = { submit(input: VideoInput): Promise<VideoStep>; poll?(input: VideoInput, taskId: string): Promise<VideoStep> };
export type VideoInput = GenerateProviderMediaInput & { seconds: number; resolution: string; ratio: string; images: string[]; definition: VideoModel };

export async function videoJson(input: VideoInput, path: string, init: RequestInit): Promise<Record<string, unknown>> {
  input.signal?.throwIfAborted();
  const url = input.baseUrl.replace(/\/+$/, "") + "/" + path.replace(/^\/+/, "");
  const response = await fetchWithProviderRetry(url, { ...init, signal: input.signal, redirect: "error" },
    { baseUrl: input.baseUrl, maxAttempts: 1 });
  if (!response.ok) throw new Error(providerFailureSummary(response.status, await response.text().catch(() => "")));
  const result: unknown = await response.json().catch(() => null);
  input.signal?.throwIfAborted();
  if (!result || typeof result !== "object" || Array.isArray(result)) throw new Error("视频服务返回格式无效");
  return result as Record<string, unknown>;
}
