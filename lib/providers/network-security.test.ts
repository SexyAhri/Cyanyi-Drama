// @vitest-environment node
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";

import { assertStoredKeyDestination, boundProviderBaseUrl, requireProviderBaseUrl } from "@/lib/server/provider-policy";
import { isCredentialTransportAllowed, providerBaseUrl } from "./endpoint";
import { fetchWithProviderRetry, providerFetch } from "./http";
import { createBailianVoiceDesign } from "./voice-design";

const key = "fixture-only-private-key.927";
const base = "https://provider.invalid/v1";
const headers = { Authorization: "Bearer " + key };
const servers: Server[] = [];

async function listen(server: Server) {
  servers.push(server);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  return "http://127.0.0.1:" + (server.address() as AddressInfo).port;
}

afterEach(async () => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  await Promise.all(servers.splice(0).map(server => new Promise<void>(resolve => {
    server.close(() => resolve());
    server.closeAllConnections();
  })));
});

describe("credential transport boundaries", () => {
  it("permits only loopback HTTP by default and validates the whole saved destination", () => {
    vi.stubEnv("PROVIDER_DEV_HTTP_ORIGINS", "");
    for (const host of ["127.0.0.1", "localhost", "[::1]"]) {
      expect(requireProviderBaseUrl(`http://${host}:3333/v1/`)).toBe(`http://${host}:3333/v1`);
    }
    for (const target of ["http://public.invalid", "http://127.0.0.1.invalid", "http://192.168.1.2",
      "https://user:pass@provider.invalid", base + "?api_key=abc", base + "#key", base + "\\next"]) {
      expect(() => requireProviderBaseUrl(target)).toThrow();
    }
    expect(boundProviderBaseUrl(base, base + "/")).toBe(base);
    expect(() => boundProviderBaseUrl(base, base + "/tenant")).toThrow();
    vi.stubEnv("NODE_ENV", "production");
    expect(() => requireProviderBaseUrl("http://127.0.0.1")).toThrow();
    expect(() => requireProviderBaseUrl("http://localhost")).toThrow();
    expect(requireProviderBaseUrl(base)).toBe(base);
  });

  it.each(["development", undefined])("allows only the configured model origin in local Web and Worker (%s)", async mode => {
    vi.stubEnv("NODE_ENV", mode);
    vi.stubEnv("PROVIDER_ALLOWED_ORIGINS", "");
    const origin = "http://192.0.2.88:15000";
    const url = origin + "/v1";
    vi.stubEnv("PROVIDER_DEV_HTTP_ORIGINS", "http://example.invalid:8100, " + origin + "/");
    expect(boundProviderBaseUrl(url, url + "/")).toBe(url);
    expect(() => assertStoredKeyDestination(url, url + "/")).not.toThrow();
    expect(() => assertStoredKeyDestination(url, url + "/other")).toThrow();
    expect(() => boundProviderBaseUrl(url, url + "/other")).toThrow();
    expect(isCredentialTransportAllowed(new URL(url))).toBe(false);
    expect(providerBaseUrl(url)).toBeNull();
    const upstream = vi.fn<typeof fetch>(async () => Response.json({ ok: true }));
    vi.stubGlobal("fetch", upstream);
    await providerFetch(url)(url + "/chat/completions", { headers });
    expect(upstream).toHaveBeenCalledWith(url + "/chat/completions", expect.objectContaining({ redirect: "error" }));
    for (const invalid of ["http://192.0.2.88.invalid:15000", "http://192.0.2.88:15001", "http://192.0.2.89:15000",
      "http://user:pass@192.0.2.88:15000", url + "?key=abc", url + "#fragment"]) {
      expect(() => requireProviderBaseUrl(invalid)).toThrow();
    }
    await expect(providerFetch(url)("http://example.invalid:8100/models", { headers })).rejects.toThrow();
    vi.stubEnv("PROVIDER_ALLOWED_ORIGINS", "https://provider.invalid");
    expect(() => requireProviderBaseUrl(url)).toThrow();
    expect(requireProviderBaseUrl(base)).toBe(base);
    vi.stubEnv("PROVIDER_ALLOWED_ORIGINS", origin);
    expect(requireProviderBaseUrl(url)).toBe(url);
    vi.stubEnv("PROVIDER_DEV_HTTP_ORIGINS", url);
    expect(() => requireProviderBaseUrl(url)).toThrow();
    vi.stubEnv("PROVIDER_DEV_HTTP_ORIGINS", origin);
    vi.stubEnv("NODE_ENV", "production");
    expect(() => requireProviderBaseUrl(url)).toThrow();
    await expect(providerFetch(url)(url + "/chat/completions", { headers })).rejects.toThrow();
    expect(upstream).toHaveBeenCalledOnce();
  });

  it("rejects unexpected hosts, ports, plaintext and query credentials before any I/O", async () => {
    const fetchMock = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", fetchMock);
    vi.stubEnv("PROVIDER_ALLOWED_ORIGINS", "https://provider.invalid, https://second.invalid:443");
    for (const url of ["https://second.invalid/endpoint", "https://provider.invalid:444/", "http://provider.invalid/",
      "https://provider.invalid.invalid/", base + "?access_token=anything", base + "?id=" + key, base + "/" + key]) {
      await expect(providerFetch(base)(url, { headers })).rejects.toThrow();
    }
    await expect(providerFetch("https://unlisted.invalid")("https://unlisted.invalid/models", { headers })).rejects.toThrow();
    await expect(fetchWithProviderRetry(new Request(base, { headers }))).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("never follows redirects, including a same-origin 307 with a secret body", async () => {
    let deliveries = 0, accepted = 0;
    const target = await listen(createServer((_req, res) => { deliveries++; res.end(); }));
    const original = await listen(createServer((req, res) => {
      if (req.url === "/unexpected") { deliveries++; res.end(); return; }
      if (req.headers.authorization === headers.Authorization) accepted++;
      res.writeHead(307, { Location: req.url === "/local" ? "/unexpected" : target });
      res.end();
    }));
    for (const path of ["/local", "/other"]) {
      await expect(providerFetch(original)(original + path, {
        method: "POST", headers, body: "sensitive", redirect: "follow",
      })).rejects.toThrow("fetch failed");
    }
    expect(accepted).toBe(2);
    expect(deliveries).toBe(0);
  });

  it("does not expose malformed header values or send HTTPS traffic when certificate checks are disabled", async () => {
    const fetchMock = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", fetchMock);
    await expect(providerFetch(base)(base, { headers: { Authorization: key + "\ninvalid" } })).rejects.toThrow(/^渠道鉴权头无效$/);
    vi.stubEnv("NODE_TLS_REJECT_UNAUTHORIZED", "0");
    await expect(providerFetch(base)(base, { headers })).rejects.toThrow("已阻止");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("accepts only a complete signed CV header and filters echoed access keys", async () => {
    const authorization = "HMAC-SHA256 Credential=AKLTtest/20260301/cn-north-1/cv/request, SignedHeaders=host;x-date, Signature=" + "a".repeat(64);
    const fetchMock = vi.fn<typeof fetch>(async () => Response.json({ id: "AKLTtest" }));
    vi.stubGlobal("fetch", fetchMock);
    const response = await providerFetch(base)(base, { headers: { authorization } });
    expect(await response.json()).toEqual({ id: "[redacted]" });
    for (const invalid of [authorization.slice(0, -1), authorization + ", Bearer other", "Bearer key1, Bearer key2"]) {
      await expect(providerFetch(base)(base, { headers: { authorization: invalid } })).rejects.toThrow("鉴权头无效");
    }
    await expect(providerFetch(base)(base, { headers: { authorization, "api-key": key } })).rejects.toThrow("鉴权头无效");
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it.each(["Authorization", "X-API-Key", "X-Goog-Api-Key", "xi-api-key", "api-key"])("filters echoed %s in split streams and strips upstream headers", async name => {
    const raw = "data: " + key + key + " 中文 " + key + "\n\ndata: [DONE]\n\n";
    const bytes = new TextEncoder().encode(raw);
    const fetchMock = vi.fn<typeof fetch>(async () => new Response(new ReadableStream({
      start(controller) {
        for (const byte of bytes) controller.enqueue(new Uint8Array([byte]));
        controller.close();
      },
    }), { headers: { "Content-Type": "text/event-stream; charset=utf-8", "X-Trace": key, "Set-Cookie": key } }));
    vi.stubGlobal("fetch", fetchMock);
    const response = await providerFetch(base)(new Request(base, {
      headers: { [name]: name === "Authorization" ? "Key " + key : key },
    }));
    expect(await response.text()).toBe(raw.replaceAll(key, "[redacted]"));
    expect([...response.headers]).toEqual([["content-type", "text/event-stream"]]);
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ redirect: "error", cache: "no-store" });
  });

  it("does not expose provider errors, header trace data or arbitrary network exceptions", async () => {
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response("internal private diagnostics " + key, { status: 403, headers: { "X-Error": key } }))
      .mockRejectedValueOnce(new Error("secret details " + key));
    vi.stubGlobal("fetch", fetchMock);
    const result = await providerFetch(base)(base, { headers });
    expect(result.status).toBe(403);
    expect(await result.json()).toEqual({ message: "unauthorized", error: { message: "unauthorized" } });
    expect(result.headers.has("X-Error")).toBe(false);
    await expect(providerFetch(base)(base, { headers })).rejects.toThrow(/^Provider fetch failed$/);
  });

  it.each([200, 401, 500])("discards voice provider errors even for HTTP %i", async status => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ code: key, message: "internal server details " + key }, { status })));
    const error = await createBailianVoiceDesign({ voicePrompt: "清晰温柔", previewText: "这是隔离测试文本", preferredName: "sample", language: "zh" }, key, base)
      .catch((reason: Error) => reason.message);
    expect(error).toContain("VOICE_DESIGN_PROVIDER_FAILED:" + status);
    expect(error).not.toContain("internal");
    expect(error).not.toContain(key);
  });
});
