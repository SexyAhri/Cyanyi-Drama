import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  attachSessionCookie: vi.fn((response: Response) => response),
  channelFindMany: vi.fn(),
  ensureAnonymousUser: vi.fn(),
  requireAdmin: vi.fn(),
  transaction: vi.fn(),
  txChannelFindFirst: vi.fn(),
  txChannelCreate: vi.fn(),
  txChannelUpdate: vi.fn(),
  txProviderModelDeleteMany: vi.fn(),
  txProviderModelUpsert: vi.fn(),
  txProviderModelFindMany: vi.fn(),
}));

vi.mock("@/lib/server/auth", () => {
  class AdminRequiredError extends Error {}
  return {
    AdminRequiredError,
    attachSessionCookie: mocks.attachSessionCookie,
    ensureAnonymousUser: mocks.ensureAnonymousUser,
    requireAdmin: mocks.requireAdmin,
  };
});

vi.mock("@/lib/server/crypto", () => ({
  decryptSecret: vi.fn(() => JSON.stringify(["secret-1", "secret-2"])),
  encryptSecret: vi.fn((value: string) => `encrypted:${value}`),
}));

vi.mock("@/lib/server/prisma", () => ({
  prisma: {
    $transaction: mocks.transaction,
    channel: { findMany: mocks.channelFindMany },
  },
}));

import { AdminRequiredError } from "@/lib/server/auth";
import { GET, PUT } from "./route";

describe("channel administration", () => {
  afterEach(() => vi.unstubAllEnvs());

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.ensureAnonymousUser.mockResolvedValue({
      user: { id: "admin-1", role: "ADMIN" },
      sessionId: null,
    });
    mocks.requireAdmin.mockResolvedValue({ id: "admin-1", role: "ADMIN" });
    mocks.txProviderModelFindMany.mockResolvedValue([]);
    mocks.transaction.mockImplementation((callback) =>
      callback({
        channel: {
          create: mocks.txChannelCreate,
          findFirst: mocks.txChannelFindFirst,
          update: mocks.txChannelUpdate,
        },
        providerModel: {
          deleteMany: mocks.txProviderModelDeleteMany,
          upsert: mocks.txProviderModelUpsert,
          findMany: mocks.txProviderModelFindMany,
        },
      }),
    );
  });

  it("omits legacy inline credentials without breaking the channel list", async () => {
    mocks.channelFindMany.mockResolvedValue([{
      id: "id", providerKey: "custom", name: "Example", protocol: "openai-compatible", baseUrl: "https://provider.invalid",
      models: [{ id: "img", modelId: "img", modelType: "image", name: "Sample", selected: true, capabilitiesJson: JSON.stringify({
        modalities: ["image"], mediaTemplate: { version: 1, mediaType: "image", mode: "sync",
          create: { method: "POST", path: "create", headers: { Authorization: "Bearer inline-private-value" } },
          response: { outputUrlPath: "$.url" } },
      }) }],
    }]);
    const response = await GET();
    const payload = await response.json();
    expect(payload.channels[0].models[0].capabilities.mediaTemplateInvalid).toBe(true);
    expect(JSON.stringify(payload)).not.toContain("inline-private-value");
  });

  it("hides old embedded credentials and refuses to save a key in a channel path", async () => {
    const urls = ["https://user:legacy-private@provider.invalid", "https://provider.invalid/v1?token=legacy-private"];
    mocks.channelFindMany.mockResolvedValue(urls.map((baseUrl, id) => ({
      baseUrl, id, name: "channel", protocol: "openai-compatible", models: [],
    })));
    const data = await (await GET()).json();
    expect(data.channels.map((channel: { baseUrl: string }) => channel.baseUrl)).toEqual(["", ""]);
    expect(JSON.stringify(data)).not.toContain("legacy-private");
    const save = await PUT(new Request("http://localhost/api/channels", {
      method: "PUT", body: JSON.stringify({ name: "Example", protocol: "openai-compatible",
        baseUrl: "https://provider.invalid/v1/fixture-key", apiKeys: ["fixture-key"] }),
    }));
    expect(save.status).toBe(400);
    expect(await save.text()).not.toContain("fixture-key");
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it("never returns plaintext API keys, including to administrators", async () => {
    mocks.channelFindMany.mockResolvedValue([
      {
        id: "channel-1",
        name: "System channel",
        providerKey: "custom",
        protocol: "openai-compatible",
        baseUrl: "https://upstream.example.com/v1",
        encryptedApiKeys: "ciphertext",
        models: [],
      },
    ]);

    const response = await GET();
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(payload.channels[0]).toMatchObject({
      apiKeys: [],
      apiKeyCount: 2,
      baseUrl: "https://upstream.example.com/v1",
    });
    expect(JSON.stringify(payload)).not.toContain("secret-1");
  });

  it("rejects channel management for non-administrators", async () => {
    mocks.requireAdmin.mockRejectedValue(new AdminRequiredError());

    const response = await PUT(
      new Request("http://localhost/api/channels", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      }),
    );

    expect(response.status).toBe(403);
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it("keeps private capability data and the key count out of the public view", async () => {
    mocks.ensureAnonymousUser.mockResolvedValue({ user: { id: "viewer", role: "USER" }, sessionId: null });
    mocks.channelFindMany.mockResolvedValue([{
      id: "id", providerKey: "custom", protocol: "openai-compatible", name: "example",
      baseUrl: "https://private.test/v1", encryptedApiKeys: "ciphertext",
      models: [{ id: "m", modelId: "custom-image", modelType: "image", name: "Custom", selected: true,
        capabilitiesJson: JSON.stringify({ modalities: ["image"], privateField: "internal",
          mediaTemplate: { version: 1, mediaType: "image", mode: "sync", create: { method: "POST",
            path: "images", headers: { "X-Internal": "internal" } }, response: { outputUrlPath: "$.url" } } }) }],
    }]);
    const response = await GET();
    const payload = await response.json();
    expect(payload.channels[0].models[0].capabilities.modalities).toContain("image");
    expect(JSON.stringify(payload)).not.toMatch(/private\.test|internal|ciphertext|mediaTemplate|apiKeyCount/);
    expect(response.headers.get("Cache-Control")).toContain("no-store");
  });

  it("keeps a development HTTP channel's keys only at the same address", async () => {
    const origin = "http://192.0.2.88:15000";
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("PROVIDER_DEV_HTTP_ORIGINS", origin);
    mocks.txChannelFindFirst.mockResolvedValue({
      id: "channel-1", baseUrl: origin + "/v1", encryptedApiKeys: "ciphertext",
    });
    mocks.txChannelUpdate.mockResolvedValue({ id: "channel-1" });
    const save = (path: string) => PUT(new Request("http://localhost/api/channels", {
      method: "PUT", body: JSON.stringify({
        id: "channel-1", name: "Channel", protocol: "openai-compatible", baseUrl: origin + path,
      }),
    }));
    expect((await save("/v1/")).status).toBe(200);
    expect((await save("/other")).status).toBe(400);
    vi.stubEnv("NODE_ENV", "production");
    expect((await save("/v1")).status).toBe(400);
    expect(mocks.txChannelUpdate).toHaveBeenCalledOnce();
  });

  it("does not move stored credentials to a new base URL", async () => {
    mocks.txChannelFindFirst.mockResolvedValue({ id: "channel-1", baseUrl: "https://one.test/v1", encryptedApiKeys: "ciphertext" });
    const save = (apiKeys?: string[]) => PUT(new Request("http://localhost/api/channels", {
      method: "PUT", body: JSON.stringify({ id: "channel-1", name: "Channel", protocol: "openai-compatible",
        baseUrl: "https://two.test/v1", apiKeys }),
    }));
    expect((await save()).status).toBe(400);
    expect(mocks.txChannelUpdate).not.toHaveBeenCalled();
    mocks.txChannelUpdate.mockResolvedValue({ id: "channel-1" });
    const result = await save(["fixture-rotation"]);
    expect(result.status).toBe(200);
    expect(await result.text()).not.toContain("fixture-rotation");
    expect(mocks.txChannelUpdate.mock.calls[0][0].data.encryptedApiKeys).toBeTruthy();
  });

  it("returns 400 when a new channel has no API key", async () => {
    mocks.txChannelFindFirst.mockResolvedValue(null);

    const response = await PUT(
      new Request("http://localhost/api/channels", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "New channel",
          protocol: "openai-compatible",
          baseUrl: "https://upstream.example.com/v1",
          apiKeys: [],
          models: [],
        }),
      }),
    );

    await expect(response.json()).resolves.toEqual({
      message: "新建渠道时至少需要一个 API Key",
    });
    expect(response.status).toBe(400);
  });

  it("preserves stored API keys when an existing channel is saved blank", async () => {
    mocks.txChannelFindFirst.mockResolvedValue({
      id: "channel-1",
      baseUrl: "https://upstream.example.com/v1/",
      encryptedApiKeys: "ciphertext",
    });
    mocks.txChannelUpdate.mockResolvedValue({ id: "channel-1" });

    const response = await PUT(
      new Request("http://localhost/api/channels", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: "channel-1",
          name: "Updated channel",
          protocol: "openai-compatible",
          baseUrl: "https://upstream.example.com/v1",
        }),
      }),
    );
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(mocks.txChannelUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.not.objectContaining({ encryptedApiKeys: expect.anything() }),
      }),
    );
    expect(payload.channel).toMatchObject({
      id: "channel-1",
      apiKeys: [],
      apiKeyCount: 2,
    });
  });

  it("creates an ElevenLabs channel with the correct provider key", async () => {
    mocks.txChannelFindFirst.mockResolvedValue(null);
    mocks.txChannelCreate.mockResolvedValue({ id: "channel-elevenlabs", providerKey: "elevenlabs" });
    mocks.txProviderModelDeleteMany.mockResolvedValue({ count: 0 });

    const response = await PUT(
      new Request("http://localhost/api/channels", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: "channel-elevenlabs",
          name: "ElevenLabs",
          protocol: "elevenlabs",
          baseUrl: "https://api.elevenlabs.io/v1",
          apiKeys: ["secret"],
          models: [],
          modelIds: [],
        }),
      }),
    );
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(mocks.txChannelCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({
        protocol: "elevenlabs",
        providerKey: "elevenlabs",
      }),
    });
    expect(payload.channel).toMatchObject({
      id: "channel-elevenlabs",
      protocol: "elevenlabs",
      providerKey: "elevenlabs",
      apiKeyCount: 1,
    });
  });

  it("rejects unsupported protocols instead of storing them as OpenAI compatible", async () => {
    const response = await PUT(
      new Request("http://localhost/api/channels", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Broken channel",
          protocol: "not-a-provider",
          baseUrl: "https://upstream.example.com/v1",
          apiKeys: ["secret"],
        }),
      }),
    );

    expect(response.status).toBe(400);
    expect(mocks.transaction).not.toHaveBeenCalled();
  });
});
