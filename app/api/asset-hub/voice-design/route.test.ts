import { afterEach, describe, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({
  key: "isolated-key-773454", create: vi.fn(), update: vi.fn(),
  settle: vi.fn(async () => undefined), lookup: vi.fn(),
}));
vi.mock("@/lib/server/auth", () => ({
  attachSessionCookie: (response: Response) => response,
  ensureAnonymousUser: async () => ({ user: { id: "user-1", role: "USER" }, sessionId: null }),
}));
vi.mock("@/lib/billing/service", () => ({
  BillingError: class BillingError extends Error {},
  reserveMediaTaskCharge: vi.fn(), settleMediaTaskCharge: fixture.settle,
}));
vi.mock("@/lib/server/crypto", () => ({ decryptSecret: () => JSON.stringify([fixture.key]) }));
vi.mock("@/lib/server/prisma", () => ({ prisma: { channel: { findFirst: fixture.lookup } } }));
vi.mock("@/lib/media/task-store", () => ({ createDatabaseMediaTaskStore: () => fixture }));

import { POST } from "./route";

afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); vi.restoreAllMocks(); });

describe("voice design request and task errors", () => {
  it.each([200, 401, 503])("does not copy upstream details into a user response or task at HTTP %i", async status => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    fixture.lookup.mockResolvedValue({
      providerKey: "bailian", protocol: "openai-compatible", baseUrl: "https://provider.invalid", encryptedApiKeys: "opaque",
      models: [{ modelId: "qwen-voice-design", selected: true, modelType: "voicedesign" }],
    });
    const upstream = vi.fn<typeof fetch>(async () => Response.json({
      code: "sensitive upstream details", message: "authorization: Bearer " + fixture.key,
    }, { status }));
    vi.stubGlobal("fetch", upstream);
    const response = await POST(new Request("http://localhost/api/asset-hub/voice-design", {
      method: "POST", body: JSON.stringify({ channelId: "c", voicePrompt: "温柔", previewText: "这是一段预览文本" }),
    }));
    expect(response.status).toBe(400);
    expect(upstream).toHaveBeenCalledOnce();
    const [target, init] = upstream.mock.calls[0];
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer " + fixture.key);
    expect(init?.redirect).toBe("error");
    const message = (await response.json()).message;
    expect(fixture.update.mock.calls.at(-1)?.[0]).toMatchObject({ status: "failed", error: { message } });
    expect(fixture.settle).toHaveBeenCalledWith("user-1", expect.any(String), false);
    const visible = JSON.stringify([target, init?.body, message, fixture.create.mock.calls, fixture.update.mock.calls, log.mock.calls]);
    expect(visible).not.toContain(fixture.key);
    expect(visible).not.toMatch(/sensitive upstream details|authorization: Bearer/i);
  });
});
