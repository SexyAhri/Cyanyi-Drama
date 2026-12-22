import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { apiRequestPolicy, clientIp, requestBucket } from "./public-api-policy";
import { assertProductionEnvironment } from "./production-environment";

const publicOrigin = "https://studio.invalid";
const proxy = { host: "studio.invalid", "x-forwarded-proto": "https", origin: publicOrigin, "sec-fetch-site": "same-origin" };

function request(path: string, headers: Record<string, string>, method = "POST") {
  return new Request("http://127.0.0.1:3456" + path, { method, headers });
}

beforeEach(() => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("APP_BASE_URL", publicOrigin);
  vi.stubEnv("APP_SECRET", "synthetic-high-entropy-test-value-12345678");
  vi.stubEnv("POSTGRES_PASSWORD", "");
  vi.stubEnv("PROVIDER_ALLOWED_ORIGINS", "");
  vi.stubEnv("NODE_TLS_REJECT_UNAUTHORIZED", "1");
});
afterEach(() => vi.unstubAllEnvs());

describe("reverse proxy API contract", () => {
  it.each(["/api/models", "/api/channels", "/api/admin/settings", "/api/auth/setup", "/api/auth/login",
    "/api/chat", "/api/projects/p/workflows", "/api/media/tasks"])("checks browser writes to %s against the fixed public origin", path => {
    const valid = { ...proxy, cookie: "cyanyi_session=fixture" };
    expect(apiRequestPolicy(request(path, valid))).toEqual({ allowed: true, privateResponse: true });
    for (const changes of [
      { origin: "null" }, { origin: "https://other.invalid" }, { origin: "https://studio.invalid:8443" },
      { origin: "http://127.0.0.1:3456" }, { "sec-fetch-site": "cross-site" }, { "sec-fetch-site": "same-site" },
      { host: "other.invalid" }, { "x-forwarded-proto": "http" },
    ]) expect(apiRequestPolicy(request(path, { ...valid, ...changes })).allowed).toBe(false);
    const absent = request(path, valid, "DELETE");
    absent.headers.delete("origin");
    expect(apiRequestPolicy(absent).allowed).toBe(false);
  });

  it("preserves signature-checked notifications, OAuth callbacks, media input and read access", () => {
    const external = { ...proxy, origin: "https://outside.invalid", "sec-fetch-site": "cross-site" };
    expect(apiRequestPolicy(request("/api/billing/topup/notify", external)).allowed).toBe(true);
    expect(apiRequestPolicy(request("/api/billing/topup/notify-extra", external)).allowed).toBe(false);
    expect(apiRequestPolicy(request("/api/auth/oauth/github/callback", external, "GET")).allowed).toBe(true);
    expect(apiRequestPolicy(request("/api/media/provider-input", external, "GET")).allowed).toBe(true);
    expect(apiRequestPolicy(request("/api/channels", proxy, "GET")).privateResponse).toBe(true);
    expect(apiRequestPolicy(request("/api/asset-hub/voice-design", { host: proxy.host, "x-forwarded-proto": "https" })).allowed).toBe(true);
  });

  it("keeps development HTTP usable for the actual browser host and port", () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("APP_BASE_URL", "http://localhost:3000");
    const local = { host: "localhost:3476", origin: "http://localhost:3476" };
    expect(apiRequestPolicy(request("/api/channels", local, "PUT")).allowed).toBe(true);
    expect(apiRequestPolicy(request("/api/channels", { ...local, origin: "http://localhost:9999" }, "PUT")).allowed).toBe(false);
    expect(apiRequestPolicy(request("/api/channels", {}, "PUT")).allowed).toBe(false);
  });

  it("uses the overwritten real IP and ignores arbitrary forwarded-for chains in production", () => {
    const spoofed = { "x-forwarded-for": "198.51.100.1, 203.0.113.100" };
    expect(clientIp(new Headers(spoofed))).toBe("unknown");
    expect(clientIp(new Headers({ ...spoofed, "x-real-ip": "203.0.113.5" }))).toBe("203.0.113.5");
    expect(clientIp(new Headers({ "x-real-ip": "not-an-ip" }))).toBe("unknown");
  });

  it("shares rate windows across related calls without counting read-only polling", () => {
    expect(requestBucket("/api/models", "POST")).toEqual(requestBucket("/api/channels", "PUT"));
    expect(requestBucket("/api/models", "POST")?.limit).toBe(60);
    expect(requestBucket("/api/projects/p/episodes/e/canvas/generate", "POST")?.limit).toBe(120);
    expect(requestBucket("/api/auth/email-code", "POST")?.limit).toBe(15);
    expect(requestBucket("/api/media/tasks", "GET")).toBeNull();
    expect(requestBucket("/api/billing/topup/notify", "POST")).toBeNull();
  });
});

describe("production configuration", () => {
  it("accepts explicit HTTPS origins and does not need provider credentials at startup", () => {
    vi.stubEnv("PROVIDER_ALLOWED_ORIGINS", "https://one.invalid,https://other.invalid:8443");
    expect(assertProductionEnvironment).not.toThrow();
  });

  it.each([
    ["APP_BASE_URL", ""], ["APP_BASE_URL", "http://studio.invalid"], ["APP_BASE_URL", publicOrigin + "/v1"],
    ["APP_BASE_URL", "https://user:password@studio.invalid"], ["APP_BASE_URL", publicOrigin + "?secret=x"],
    ["APP_SECRET", "change-me"], ["APP_SECRET", "weak-production-value"], ["APP_SECRET", "a".repeat(64)],
    ["APP_SECRET", "replace-with-openssl-rand-hex-32"], ["POSTGRES_PASSWORD", "replace-with-openssl-rand-hex-32"],
    ["NODE_TLS_REJECT_UNAUTHORIZED", "0"], ["PROVIDER_ALLOWED_ORIGINS", publicOrigin + "/v1"],
    ["PROVIDER_ALLOWED_ORIGINS", "http://localhost"], ["PROVIDER_ALLOWED_ORIGINS", "https://ok.invalid,"],
    ["PROVIDER_ALLOWED_ORIGINS", "https://*.invalid"],
  ])("rejects invalid %s before accepting requests", (name, value) => {
    vi.stubEnv(name, value);
    expect(assertProductionEnvironment).toThrow();
  });

  it("allows local development HTTP without production secrets", () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("APP_BASE_URL", "http://localhost:3000");
    vi.stubEnv("APP_SECRET", "");
    expect(assertProductionEnvironment).not.toThrow();
  });
});
