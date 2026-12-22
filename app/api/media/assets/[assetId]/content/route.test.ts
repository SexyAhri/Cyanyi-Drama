import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "./route";

const { findFirst, read } = vi.hoisted(() => ({ findFirst: vi.fn(), read: vi.fn() }));
vi.mock("@/lib/server/prisma", () => ({ prisma: { mediaAsset: { findFirst } } }));
vi.mock("@/lib/server/auth", () => ({
  ensureAnonymousUser: async () => ({ user: { id: "owner" }, sessionId: "session" }),
  attachSessionCookie: (response: Response) => response,
}));
vi.mock("@/lib/storage", () => ({ contentTypeForKey: () => "video/mp4", readStoredObject: read }));

function load(headers: HeadersInit) {
  return GET(new Request("http://localhost/api/media/assets/clip/content", { headers }), {
    params: Promise.resolve({ assetId: "clip" }),
  });
}

describe("authenticated media playback", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    findFirst.mockResolvedValue({ storageKey: "uploads/shot.mp4", mimeType: "video/mp4" });
    read.mockResolvedValue(new TextEncoder().encode("[012345]").subarray(1, 7));
  });

  it.each([
    ["bytes=0-", "012345", "0-5"],
    ["bytes=2-3", "23", "2-3"],
    ["bytes=4-90", "45", "4-5"],
    ["bytes=-2", "45", "4-5"],
    ["bytes=-9", "012345", "0-5"],
  ])("returns the requested slice for %s", async (range, content, interval) => {
    const res = await load({ range });
    expect(res.status).toBe(206);
    expect(res.headers.get("accept-ranges")).toBe("bytes");
    expect(res.headers.get("content-length")).toBe(String(content.length));
    expect(res.headers.get("content-range")).toBe(`bytes ${interval}/6`);
    expect(res.headers.get("content-type")).toBe("video/mp4");
    expect(await res.text()).toBe(content);
  });

  it.each(["bytes=6-", "bytes=5-3", "bytes=-0"])("rejects an unavailable range %s", async range => {
    const res = await load({ range });
    expect(res.status).toBe(416);
    expect(res.headers.get("content-range")).toBe("bytes */6");
    expect(await res.text()).toBe("");
  });

  it("keeps ordinary downloads intact for unsupported ranges and unmatched validators", async () => {
    for (const headers of [{}, { range: "bytes=1-2,4-5" }, { range: "bytes=2-", "if-range": "old" }]) {
      const res = await load(new Headers(headers as Record<string, string>));
      expect(res.status).toBe(200);
      expect(res.headers.get("content-range")).toBeNull();
      expect(res.headers.get("content-length")).toBe("6");
      expect(await res.text()).toBe("012345");
    }
  });

  it("also seeks in inline audio", async () => {
    findFirst.mockResolvedValue({ url: "data:audio/mpeg;base64,MDEyMzQ1" });
    const res = await load({ range: "bytes=2-3" });
    expect(res.status).toBe(206);
    expect(await res.text()).toBe("23");
  });

  it("checks ownership before reading content or exposing the file size", async () => {
    findFirst.mockResolvedValue(null);
    const res = await load({ range: "bytes=2-" });
    expect(findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: "clip", task: { userId: "owner" } },
    }));
    expect(res.status).toBe(404);
    expect(res.headers.has("content-range")).toBe(false);
    expect(read).not.toHaveBeenCalled();
  });
});
