import type { createGoogleGenerativeAI } from "@ai-sdk/google";

type Model = ReturnType<ReturnType<typeof createGoogleGenerativeAI>["languageModel"]>;
type Params = Parameters<Model["doGenerate"]>[0];
const MAX_IMAGE_BYTES = 20 * 1024 * 1024;

function imageType(bytes: Uint8Array) {
  const data = Buffer.from(bytes);
  if (data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return "image/png";
  if (data[0] === 255 && data[1] === 216 && data[2] === 255) return "image/jpeg";
  if (data.toString("ascii", 0, 4) === "RIFF" && data.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  if (["GIF87a", "GIF89a"].includes(data.toString("ascii", 0, 6))) return "image/gif";
  throw new Error("GEMINI_IMAGE_TYPE_UNSUPPORTED: 参考图片必须是 PNG、JPEG、WebP 或 GIF。");
}

/** Gemini production calls use inline image bytes, including signed local URLs. */
export async function prepareGeminiImages(params: Params): Promise<Params> {
  let remaining = MAX_IMAGE_BYTES;
  const prompt: Params["prompt"] = [];
  for (const message of params.prompt) {
    if (message.role !== "user") { prompt.push(message); continue; }
    const content: typeof message.content = [];
    for (const part of message.content) {
      if (part.type !== "file" || !part.mediaType.startsWith("image/")) { content.push(part); continue; }
      let bytes: Uint8Array;
      if (part.data.type === "url") {
        const url = part.data.url;
        if (!["http:", "https:", "data:"].includes(url.protocol)) throw new Error("GEMINI_IMAGE_URL_UNSUPPORTED");
        if (url.protocol === "data:" && url.href.length > remaining * 4 / 3 + 128) throw new Error("GEMINI_IMAGES_TOO_LARGE");
        const timeout = AbortSignal.timeout(30_000);
        const response = await fetch(url, { cache: "no-store", signal: params.abortSignal ? AbortSignal.any([params.abortSignal, timeout]) : timeout });
        if (!response.ok || !response.body) { await response.body?.cancel(); throw new Error(`GEMINI_IMAGE_FETCH_FAILED:${response.status}`); }
        if (Number(response.headers.get("content-length")) > remaining) { await response.body.cancel(); throw new Error("GEMINI_IMAGES_TOO_LARGE"); }
        const reader = response.body.getReader();
        const chunks: Uint8Array[] = [];
        let size = 0;
        try {
          while (true) {
            const next = await reader.read();
            if (next.done) break;
            size += next.value.byteLength;
            if (size > remaining) throw new Error("GEMINI_IMAGES_TOO_LARGE");
            chunks.push(next.value);
          }
          bytes = Buffer.concat(chunks);
        } catch (error) { await reader.cancel(error).catch(() => {}); throw error; }
        finally { reader.releaseLock(); }
      } else if (part.data.type === "data") {
        if (typeof part.data.data === "string" && part.data.data.length > remaining * 4 / 3 + 4) throw new Error("GEMINI_IMAGES_TOO_LARGE");
        bytes = typeof part.data.data === "string" ? Buffer.from(part.data.data, "base64") : part.data.data;
      } else { content.push(part); continue; }
      if (bytes.byteLength > remaining) throw new Error("GEMINI_IMAGES_TOO_LARGE");
      remaining -= bytes.byteLength;
      content.push({ ...part, mediaType: imageType(bytes), data: { type: "data", data: bytes } });
    }
    prompt.push({ ...message, content });
  }
  return { ...params, prompt };
}
