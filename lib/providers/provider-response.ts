import { classifyProviderFailure } from "./failure-classification";

// Only application-owned messages may cross from a provider failure to a task or client.
export function providerFailureSummary(status: number, detail: string) {
  const text = detail.slice(0, 8192);
  if (status === 401 || status === 403) return "unauthorized";
  if (status === 524 || /a timeout occurred|gateway timeout/i.test(text)) return "Provider gateway timeout";
  if (/quota[_ ]exhausted/i.test(text)) return "quota exhausted";
  if (/reference audio cannot be read/i.test(text)) return "reference audio cannot be read";
  if (/input(?:image|video)sensitivecontentdetected|reference (?:image|video).*?(?:safety|policy|sensitive)/i.test(text)) return "reference image safety rejection";
  if (/reference images? (?:are |is )?not supported|unsupported reference/i.test(text)) return "reference images are not supported";
  if (/invalid[_ -]?size|unsupported[_ -]?size|invalid resolution/i.test(text)) return "invalid size";
  if (/invalid[_ -]?duration|unsupported[_ -]?duration/i.test(text)) return "invalid duration";
  if (/safety|moderation|sensitive content|内容审核|违规/i.test(text)) return "content policy rejection";
  if (/invalid.*tool|unsupported.*tool|tool.*not support/i.test(text)) return "unsupported tool";
  const category = classifyProviderFailure(text) ?? classifyProviderFailure(`HTTP ${status}`);
  switch (category) {
    case "authentication": return "unauthorized";
    case "quota": return "insufficient quota";
    case "content_rejected": return "content policy rejection";
    case "invalid_parameters": return "invalid parameter";
    case "rate_limit": return "rate limit";
    case "timeout": return "provider timeout";
    case "network": return "network connection failed";
    case "output_validation": return "output validation failed";
    default: return status >= 400 ? `Provider request failed (${status}).` : "Provider reported an error.";
  }
}

export const providerAuthHeaders = ["authorization", "x-api-key", "x-goog-api-key", "xi-api-key", "api-key"];

// Only the signed CV header has a comma-separated grammar. Its secret stays on
// the server, so redact the access key ID if the service echoes it by itself.
const cvSignature = /^HMAC-SHA256 Credential=([a-zA-Z0-9_=-]{1,256})\/\d{8}\/cn-north-1\/cv\/request, SignedHeaders=host;x-date, Signature=[0-9a-f]{64}$/;

export function providerCredential(headers: HeadersInit | undefined) {
  let values: Headers;
  try {
    values = new Headers(headers);
  } catch {
    // Header validation errors may include the offending value.
    throw new Error("渠道鉴权头无效");
  }
  const names = providerAuthHeaders.filter(name => values.has(name));
  if (!names.length) return "";
  const value = values.get(names[0])!;
  if (names[0] === "authorization" && value.startsWith("HMAC-SHA256 ")) {
    const match = cvSignature.exec(value);
    if (names.length !== 1 || !match) throw new Error("渠道鉴权头无效");
    return match[1];
  }
  const credential = names[0] === "authorization" ? value.replace(/^(?:Bearer|Key|Token|Basic)\s+/i, "") : value;
  if (names.length !== 1 || !credential || credential.length > 8192 || credential.includes(",")) {
    throw new Error("渠道鉴权头无效");
  }
  return credential;
}

async function readFailurePrefix(response: Response) {
  const reader = response.body?.getReader();
  if (!reader) return "";
  const decoder = new TextDecoder();
  let remaining = 8192, prefix = "";
  try {
    while (remaining > 0) {
      const { done, value } = await reader.read();
      if (done) break;
      prefix += decoder.decode(value.subarray(0, remaining), { stream: true });
      remaining -= value.byteLength;
    }
    return prefix + decoder.decode();
  } catch {
    return "";
  } finally {
    void reader.cancel().catch(() => undefined);
  }
}

export async function protectProviderResponse(response: Response, credential: string) {
  if (!response.ok) {
    const message = providerFailureSummary(response.status, await readFailurePrefix(response));
    const status = response.status >= 400 ? response.status : 502;
    return Response.json({ error: { message }, message }, { status });
  }
  const headers = new Headers();
  const mime = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if (mime && !mime.includes(credential) && /^[a-z]+\/[a-z0-9.+-]+$/.test(mime)) headers.set("content-type", mime);
  if (!response.body) return new Response(null, { status: response.status, headers });

  // A provider can echo a token in a 200 error envelope or SSE frame. Hold only
  // a matching suffix, so ordinary deltas and stream completion are not delayed.
  const token = Buffer.from(credential);
  let pending = Buffer.alloc(0);
  const filtered = response.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      const bytes = pending.length ? Buffer.concat([pending, chunk]) : Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength);
      let offset = 0;
      for (let at = bytes.indexOf(token); at >= 0; at = bytes.indexOf(token, offset)) {
        if (at > offset) controller.enqueue(bytes.subarray(offset, at));
        controller.enqueue(Buffer.from("[redacted]"));
        offset = at + token.length;
      }
      let end = bytes.length;
      for (let i = Math.max(offset, end - token.length + 1); i < end; i++) {
        if (bytes[i] === token[0] && token.subarray(0, end - i).equals(bytes.subarray(i))) {
          end = i;
          break;
        }
      }
      pending = Buffer.from(bytes.subarray(end));
      if (offset < end) controller.enqueue(bytes.subarray(offset, end));
    },
    flush(controller) {
      if (pending.length) controller.enqueue(pending);
    },
  }));
  return new Response(filtered, { status: response.status, headers });
}
