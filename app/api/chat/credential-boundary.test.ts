import { afterEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({
  key: "fixture-protected-server-credential", origin: "https://server-channel.invalid/v1",
}));

vi.mock("@/lib/server/auth", () => ({
  attachSessionCookie: (response: Response) => response,
  ensureAnonymousUser: async () => ({ user: { id: "user-1", role: "USER" }, sessionId: null }),
}));
vi.mock("@/lib/server/channel-runtime", () => ({
  resolveChannelRuntime: async () => ({
    channelId: "configured", providerKey: "custom", protocol: "openai-compatible",
    apiKey: fixture.key, baseUrl: fixture.origin, model: "fixture-text",
  }),
}));
vi.mock("@/lib/billing/language-model", () => ({ billedLanguageModel: (model: unknown) => model }));
vi.mock("@/lib/settings/runtime-store", () => ({ loadUserRuntimeSettings: async () => ({}) }));

import { POST } from "./route";

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("chat server credential boundary", () => {
  it.each(["success", "http-error", "stream-error"])("protects real SDK output and logs on %s", async mode => {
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
    if (mode === "success") expect(body).toContain("safe-answer [redacted]");
    const visible = JSON.stringify([body, log.mock.calls, warn.mock.calls, init?.body]);
    expect(visible).not.toContain(fixture.key);
    expect(visible).not.toMatch(/raw-upstream-diagnostic|server-channel.invalid|untrusted-client-key|untrusted.invalid/);
    expect(log).not.toHaveBeenCalled();
  });
});
