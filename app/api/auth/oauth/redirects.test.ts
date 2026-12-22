import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const flow = vi.hoisted(() => ({ begin: vi.fn(), complete: vi.fn() }));
vi.mock("@/lib/server/oauth", () => ({
  isOAuthProvider: (name: string) => name === "github",
  beginOAuthFlow: flow.begin, completeOAuthFlow: flow.complete,
  clearOAuthStateCookieHeader: () => "test_state=; HttpOnly; Max-Age=0",
}));
vi.mock("@/lib/server/auth", () => ({
  attachSessionCookie: (response: Response) => {
    response.headers.append("Set-Cookie", "test_session=opaque; Secure; HttpOnly");
    return response;
  },
}));

import { GET as begin } from "./[provider]/start/route";
import { GET as callback } from "./[provider]/callback/route";
import { GET as paymentReturn } from "@/app/api/billing/topup/return/route";

const context = { params: Promise.resolve({ provider: "github" }) };
const internal = "http://localhost:3477";
const origin = "https://studio.invalid";

beforeEach(() => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("APP_BASE_URL", origin);
});
afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks(); });

describe("redirects behind a TLS proxy", () => {
  it("sets a browser-bound state before sending the browser to the login service", async () => {
    flow.begin.mockResolvedValue({ authorizeUrl: "https://github.com/login/oauth/authorize", stateCookie: "test_state=opaque; Secure; HttpOnly" });
    const response = await begin(new Request(internal + "/api/auth/oauth/github/start"), context);
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("https://github.com/login/oauth/authorize");
    expect(response.headers.get("set-cookie")).toContain("test_state=opaque");
  });
  it("attaches the session, clears state and returns to the public origin", async () => {
    flow.complete.mockResolvedValue({ redirectPath: "/projects", sessionId: "opaque" });
    const response = await callback(new Request(internal + "/api/auth/oauth/github/callback?code=private"), context);
    expect(response.headers.get("location")).toBe(origin + "/projects");
    expect(response.headers.get("set-cookie")).toContain("test_session=opaque");
    expect(response.headers.get("set-cookie")).toContain("Max-Age=0");
  });
  it("keeps a failure, an invalid redirect and payment return on the public host", async () => {
    const request = new Request(internal + "/api/auth/oauth/github/callback?code=private");
    flow.complete.mockRejectedValueOnce(new Error("private upstream details")).mockResolvedValueOnce({ redirectPath: "//different.invalid" });
    expect((await callback(request, context)).headers.get("location")).toBe(origin + "/login?oauth_error=oauth_failed");
    expect((await callback(request, context)).headers.get("location")).toBe(origin + "/projects");
    expect((await paymentReturn(new Request(internal + "/api/billing/topup/return?sign=private"))).headers.get("location"))
      .toBe(origin + "/chat?payment=unknown");
  });
});
