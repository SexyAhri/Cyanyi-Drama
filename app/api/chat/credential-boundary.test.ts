import { afterEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({
  key: "fixture-protected-server-credential", origin: "https://server-channel.invalid/v1",
}));

vi.mock("@/lib/server/auth", () => ({
  attachSessionCookie: (response: Response) => response,
  ensureAnonymousUser: async () => ({ user: { id: "user-1", role: "USER" }, sessionId: null }),
}));
vi.mock("@/lib/server/prisma", () => ({
  prisma: { channel: { findFirst: async () => ({
    id: "configured", providerKey: "custom", protocol: "openai-compatible",
    encryptedApiKeys: "ciphertext", baseUrl: fixture.origin, models: [{ modelId: "fixture-text" }],
  }) } },
}));
vi.mock("@/lib/server/crypto", () => ({ decryptSecret: () => JSON.stringify([fixture.key]) }));
vi.mock("@/lib/model-catalog/resolver", () => ({ resolveBillingModel: async () => undefined }));
vi.mock("@/lib/billing/language-model", () => ({ billedLanguageModel: (model: unknown) => model }));
vi.mock("@/lib/settings/runtime-store", () => ({ loadUserRuntimeSettings: async () => ({}) }));

import { POST } from "./route";

afterEach(() => {
  fixture.origin = "https://server-channel.invalid/v1";
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("chat server credential boundary", () => {
  it.each(["success", "development-http", "http-error", "stream-error"])("protects real SDK output and logs on %s", async mode => {
    if (mode === "development-http") {
      vi.stubEnv("NODE_ENV", "development");
      vi.stubEnv("PROVIDER_DEV_HTTP_ORIGINS", "http://192.0.2.88:15000");
      fixture.origin = "http://192.0.2.88:15000/v1";
    }
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const error = { message: "raw-upstream-diagnostic " + fixture.key };
    const upstream = vi.fn<typeof fetch>(async () => {
      if (mode === "http-error") return Response.json({ error }, { status: 401 });
      const payload = mode === "stream-error" ? { error } : {
        id: "sample", model: "fixture-text", choices: [{ index: 0,
          delta: { role: "assistant", content: "safe-answer " + fixture.key }, finish_reason: "stop" }],
      };
      return new Response("data: " + JSON.stringify(payload) + "\n\ndata: [DONE]\n\n", {
        headers: { "Content-Type": "text/event-stream" },
      });
    });
    vi.stubGlobal("fetch", upstream);
    const response = await POST(new Request("http://localhost/api/chat", {
      method: "POST", body: JSON.stringify({
        content: "你好", model: "fixture-text",
        metadata: { channelId: "configured", apiKey: "untrusted-client-key", baseUrl: "https://untrusted.invalid" },
      }),
    }));
    const body = await response.text();
    expect(upstream).toHaveBeenCalledOnce();
    const [target, init] = upstream.mock.calls[0];
    expect(target).toBe(fixture.origin + "/chat/completions");
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer " + fixture.key);
    expect(init).toMatchObject({ redirect: "error", cache: "no-store" });
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(body).toContain("message.done");
    if (mode === "success" || mode === "development-http") expect(body).toContain("safe-answer [redacted]");
    const visible = JSON.stringify([body, log.mock.calls, warn.mock.calls, init?.body]);
    expect(visible).not.toContain(fixture.key);
    expect(visible).not.toContain(fixture.origin);
    expect(visible).not.toMatch(/raw-upstream-diagnostic|server-channel.invalid|untrusted-client-key|untrusted.invalid/);
    expect(log).not.toHaveBeenCalled();
  });
});
