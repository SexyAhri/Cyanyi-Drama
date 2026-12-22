import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { submitCredentials } from "./credential-request";

const origin = "https://studio.invalid:4443";
const payload = { password: "fixture-only-credential" };
const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubGlobal("window", { location: { origin } });
  vi.stubGlobal("fetch", fetchMock.mockResolvedValue(Response.json({ ok: true })));
});
afterEach(() => {
  fetchMock.mockReset();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("browser credential submission", () => {
  it.each([
    ["/api/auth/login", "POST"], ["/api/auth/register", "POST"], ["/api/auth/email-code", "POST"],
    ["/api/auth/setup", "POST"], ["/api/channels", "PUT"], ["/api/admin/settings", "PUT"], ["/api/models", "POST"],
  ] as const)("submits to %s only once, with credentials only in JSON", async (path, method) => {
    await submitCredentials(path, payload);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe(origin + path);
    expect(init).toEqual({
      method, headers: { "Content-Type": "application/json" }, credentials: "same-origin",
      redirect: "error", cache: "no-store", body: JSON.stringify(payload),
    });
  });

  it("prevents unexpected paths and non-TLS origins before fetch, except for local development", () => {
    for (const path of ["/api/auth/login?key=unsafe", "//outside.invalid", "https://other.invalid/api/models", "toString"]) {
      expect(() => submitCredentials(path as "/api/auth/login", payload)).toThrow();
    }
    const location = { origin: "http://127.0.0.1:3476" };
    vi.stubGlobal("window", { location });
    expect(() => submitCredentials("/api/auth/login", payload)).toThrow();
    vi.stubEnv("NODE_ENV", "development");
    location.origin = "http://studio.invalid";
    expect(() => submitCredentials("/api/auth/login", payload)).toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
    location.origin = "http://localhost:3476";
    void submitCredentials("/api/auth/login", payload);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
