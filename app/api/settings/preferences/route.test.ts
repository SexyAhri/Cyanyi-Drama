import { beforeEach, describe, expect, it, vi } from "vitest";
import { accessibleChannelWhere } from "@/lib/server/channel-access";

const mocks = vi.hoisted(() => ({
  current: vi.fn(),
  db: {
    productionConfiguration: { findUnique: vi.fn(), upsert: vi.fn(), update: vi.fn() },
    userRuntimeSettings: { findUnique: vi.fn(), upsert: vi.fn() },
    providerModel: { findMany: vi.fn() },
    $transaction: vi.fn(),
  },
}));
vi.mock("@/lib/server/auth", () => ({ getCurrentUser: mocks.current }));
vi.mock("@/lib/server/prisma", () => ({ prisma: mocks.db }));

import { GET, PATCH } from "./route";

const db = mocks.db;
const accountKey = { userId_scopeKey: { userId: "owner", scopeKey: "project-defaults" } };
const patch = (data: unknown) => PATCH(new Request("http://localhost/api/settings/preferences?userId=other", {
  method: "PATCH",
  body: typeof data === "string" ? data : JSON.stringify(data),
}));

describe("personal creative preferences", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.current.mockResolvedValue({ id: "owner" });
    db.$transaction.mockImplementation(run => run(db));
    db.productionConfiguration.findUnique.mockResolvedValue({ published: { ttsRate: "+20%" } });
    db.userRuntimeSettings.findUnique.mockResolvedValue({ videoGenerationRatio: "16:9", videoGenerationResolution: "1080p" });
    db.providerModel.findMany.mockResolvedValue([{
      id: "row", channelId: "my-channel", modelId: "voice", modelType: "audio", capabilitiesJson: "{}",
    }]);
  });

  it("rejects an expired session before reading or saving defaults", async () => {
    mocks.current.mockResolvedValue(null);
    expect((await GET()).status).toBe(401);
    expect((await patch({ audioModel: "row" })).status).toBe(401);
    expect(db.productionConfiguration.findUnique).not.toHaveBeenCalled();
    expect(db.userRuntimeSettings.findUnique).not.toHaveBeenCalled();
    expect(db.providerModel.findMany).not.toHaveBeenCalled();
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it("loads the session owner's defaults and shared video settings without allowing caching", async () => {
    const response = await GET();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(db.productionConfiguration.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: accountKey }));
    expect(db.userRuntimeSettings.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { userId: "owner" } }));
    expect(await response.json()).toMatchObject({
      preferences: { videoRatio: "16:9", videoResolution: "1080p", ttsRate: "+20%", lipSyncModel: null },
    });
  });

  it.each([
    "{", null, { userId: "other", audioModel: "row" }, { projectId: "other" },
    { episodeTargetDurationSeconds: 181 }, { videoRatio: "9x16" }, { ttsRate: "fast" }, { lipSyncModel: "  " },
  ])("rejects malformed and out-of-scope fields before touching models or settings (%j)", async body => {
    expect((await patch(body)).status).toBe(400);
    expect(db.providerModel.findMany).not.toHaveBeenCalled();
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it.each([{ videoModel: "row" }, { audioModel: "other-channel::voice" }])(
    "fails the entire patch for an inaccessible or incompatible model (%j)", async selection => {
      const response = await patch({ ...selection, videoResolution: "4k" });
      expect(response.status).toBe(400);
      expect(db.providerModel.findMany.mock.calls[0][0].where).toMatchObject({
        selected: true, channel: { is: accessibleChannelWhere("owner") },
      });
      expect((await response.json()).message).toContain("模型");
      expect(db.$transaction).not.toHaveBeenCalled();
    },
  );

  it("saves only the owner's settings, preserves other preferences and canonicalizes model IDs", async () => {
    db.productionConfiguration.upsert.mockResolvedValue({ published: { ttsRate: "+20%", lipSyncModel: "old" } });
    db.productionConfiguration.update.mockImplementation(({ data }) => {
      db.productionConfiguration.findUnique.mockResolvedValue({ published: data.published });
    });
    db.userRuntimeSettings.upsert.mockImplementation(({ update }) => {
      db.userRuntimeSettings.findUnique.mockResolvedValue(update);
    });
    const response = await patch({ audioModel: "row", lipSyncModel: null, videoRatio: "4:5", videoResolution: "4k" });
    expect(response.status).toBe(200);
    expect(db.productionConfiguration.update).toHaveBeenCalledWith(expect.objectContaining({
      where: accountKey,
      data: expect.objectContaining({ published: { audioModel: "my-channel::voice", lipSyncModel: null, ttsRate: "+20%" } }),
    }));
    expect(db.userRuntimeSettings.upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: { userId: "owner" }, update: { videoGenerationRatio: "4:5", videoGenerationResolution: "4k" },
    }));
    expect(await response.json()).toMatchObject({
      preferences: { audioModel: "my-channel::voice", lipSyncModel: null, ttsRate: "+20%", videoRatio: "4:5", videoResolution: "4k" },
    });
  });
});
