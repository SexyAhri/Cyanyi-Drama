import { Prisma } from "@prisma/client";
import { expect, it, vi } from "vitest";

const { persistEpisodeSplits } = vi.hoisted(() => ({ persistEpisodeSplits: vi.fn() }));
vi.mock("@/lib/episodes/split", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/episodes/split")>(),
  persistEpisodeSplits,
  updateManuscriptMetadata: vi.fn().mockResolvedValue({ id: "manuscript" }),
}));
vi.mock("@/lib/server/auth", () => ({
  ensureAnonymousUser: vi.fn().mockResolvedValue({ user: { id: "owner" }, sessionId: null }),
  attachSessionCookie: (response: Response) => response,
}));

import { POST } from "./route";

it("returns an actionable save error when the split transaction expires", async () => {
  persistEpisodeSplits.mockRejectedValueOnce(new Prisma.PrismaClientKnownRequestError(
    "Private transaction diagnostics", { code: "P2028", clientVersion: "6.19.2" },
  ));
  const response = await POST(new Request("http://localhost/episodes/split", {
    method: "POST",
    body: JSON.stringify({
      manuscriptId: "manuscript",
      persist: true,
      episodes: [{ number: 1, title: "第一章", startIndex: 0, endIndex: 100 }],
    }),
  }), { params: Promise.resolve({ projectId: "project" }) });

  expect(persistEpisodeSplits).toHaveBeenCalledOnce();
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ message: "保存剧集超时，请稍后再点「拆分并创建」。" });
});
