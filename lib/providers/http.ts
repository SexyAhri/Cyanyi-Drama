import { assertProviderDestination, ProviderEndpointError } from "@/lib/server/provider-policy";
import { protectProviderResponse, providerCredential } from "./provider-response";

export type ProviderFetchOptions = {
  baseUrl?: string;
  maxAttempts?: number;
  baseDelayMs?: number;
  maxBackoffMs?: number;
  fetchImpl?: typeof fetch;
  sleep?: (delayMs: number) => Promise<void>;
  now?: () => number;
};

/** Hand the SDK the same bound transport used by the built-in adapters. */
export function providerFetch(baseUrl: string): typeof fetch {
  return (url, init) => fetchWithProviderRetry(url, init, { baseUrl });
}

export async function fetchWithProviderRetry(
  input: RequestInfo | URL,
  init?: RequestInit,
  options: ProviderFetchOptions = {},
) {
  const maxAttempts = Math.max(1, Math.floor(options.maxAttempts ?? 1));
  const baseDelayMs = Math.max(0, options.baseDelayMs ?? 1_000);
  const maxBackoffMs = Math.max(baseDelayMs, options.maxBackoffMs ?? 30_000);
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? Date.now;
  const url = input instanceof Request ? input.url : input.toString();
  const credential = providerCredential(init?.headers ?? (input instanceof Request ? input.headers : undefined));
  if (credential && !options.baseUrl) throw new ProviderEndpointError("缺少渠道绑定地址");
  if (credential || options.baseUrl !== undefined) {
    assertProviderDestination(url, options.baseUrl);
    if (credential && (url.includes(credential) || url.includes(encodeURIComponent(credential)))) {
      throw new ProviderEndpointError("请求地址中不能包含渠道密钥");
    }
  }

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    let response: Response;
    try {
      response = await fetchImpl(input, credential || options.baseUrl !== undefined
        ? { ...init, redirect: "error", cache: "no-store" }
        : init);
    } catch (error) {
      if (!isPreTlsDisconnect(error)) {
        if (!credential) throw error;
        const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
        if (signal?.aborted) signal.throwIfAborted();
        if (error instanceof Error && error.name === "TimeoutError") throw new DOMException("Provider timeout", "TimeoutError");
        throw new Error("Provider fetch failed");
      }
      if (attempt >= maxAttempts)
        throw new Error("PROVIDER_TLS_CONNECTION_RESET");
      const delayMs = Math.min(
        maxBackoffMs,
        baseDelayMs * 2 ** Math.max(0, attempt - 1),
      );
      if (options.sleep) await options.sleep(delayMs);
      else await abortableSleep(delayMs, init?.signal);
      continue;
    }
    if (response.status !== 429 || attempt >= maxAttempts) {
      return credential ? protectProviderResponse(response, credential) : response;
    }

    const retryAfterMs = parseRetryAfterMs(
      response.headers.get("retry-after"),
      now(),
    );
    const backoffMs = Math.min(
      maxBackoffMs,
      baseDelayMs * 2 ** Math.max(0, attempt - 1),
    );
    const delayMs = Math.max(retryAfterMs ?? 0, backoffMs);
    await response.body?.cancel().catch(() => undefined);
    if (options.sleep) await options.sleep(delayMs);
    else await abortableSleep(delayMs, init?.signal);
  }

  throw new Error("PROVIDER_RETRY_EXHAUSTED");
}

function isPreTlsDisconnect(error: unknown) {
  const cause = error instanceof Error ? error.cause : undefined;
  return (
    cause instanceof Error &&
    /before secure TLS connection was established/i.test(cause.message)
  );
}

export function parseRetryAfterMs(value: string | null, now = Date.now()) {
  const normalized = value?.trim();
  if (!normalized) return null;
  const seconds = Number(normalized);
  if (Number.isFinite(seconds) && seconds >= 0)
    return Math.ceil(seconds * 1_000);
  const timestamp = Date.parse(normalized);
  return Number.isFinite(timestamp) ? Math.max(0, timestamp - now) : null;
}

function abortableSleep(delayMs: number, signal?: AbortSignal | null) {
  if (signal?.aborted)
    return Promise.reject(
      signal.reason ?? new DOMException("Aborted", "AbortError"),
    );
  return new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason ?? new DOMException("Aborted", "AbortError"));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, delayMs);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}
