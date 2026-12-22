import { beforeEach, describe, expect, it, vi } from "vitest";
import { accessibleChannelWhere } from "@/lib/server/channel-access";

const mocks = vi.hoisted(() => ({
  current: vi.fn(),
  project: vi.fn(),
  models: vi.fn(),
  update: vi.fn(),
}));
vi.mock("@/lib/server/auth", () => ({ getCurrentUser: mocks.current }));
vi.mock("@/lib/projects/queries", () => ({ getProject: mocks.project }));
vi.mock("@/lib/server/prisma", () => ({
  prisma: { providerModel: { findMany: mocks.models }, projectConfig: { update: mocks.update } },
}));

import { GET, PATCH } from "./route";

const projectId = "project-1";
const context = { params: Promise.resolve({ projectId }) };
const url = "http://localhost/api/projects/project-1/config?userId=other";
const patch = (data: unknown) => PATCH(new Request(url, {
  method: "PATCH",
  body: typeof data === "string" ? data : JSON.stringify(data),
}), context);
const existing = {
  lipSyncModel: "old::lip",
  capabilityOverrides: { lipSyncModel: "old::lip", video: { duration: "6s" } },
};

describe("project configuration", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.current.mockResolvedValue({ id: "owner" });
    mocks.project.mockResolvedValue({ id: projectId, config: existing });
    mocks.models.mockResolvedValue([{
      id: "lip-row", channelId: "channel", modelId: "lip", modelType: "lipsync", capabilitiesJson: "{}",
    }]);
  });

  it("rejects unauthenticated requests before accessing the project", async () => {
    mocks.current.mockResolvedValue(null);
    expect((await GET(new Request(url), context)).status).toBe(401);
    expect((await patch({ lipSyncModel: "lip-row" })).status).toBe(401);
    expect(mocks.project).not.toHaveBeenCalled();
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("looks up the project under the signed-in user and refuses other owners' projects", async () => {
    mocks.project.mockResolvedValue(null);
    expect((await GET(new Request(url), context)).status).toBe(404);
    expect((await patch({ lipSyncModel: "lip-row" })).status).toBe(404);
    expect(mocks.project.mock.calls).toEqual([["owner", projectId, { touch: false }], ["owner", projectId, { touch: false }]]);
    expect(mocks.models).not.toHaveBeenCalled();
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it.each([
    "{", { userId: "other" }, { projectId: "other" }, { videoResolution: "invalid" },
    { episodeTargetDurationSeconds: 59 }, { lipSyncModel: " " }, { capabilityOverrides: { lipSyncModel: "unchecked" } },
  ])("rejects malformed input and attempts to bypass model validation (%j)", async data => {
    expect((await patch(data)).status).toBe(400);
    expect(mocks.models).not.toHaveBeenCalled();
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it.each([{ videoModel: "lip-row" }, { lipSyncModel: "other::lip" }])(
    "rejects an incompatible or inaccessible model without updating the project (%j)", async selection => {
      const response = await patch({ ...selection, ttsRate: "+0%" });
      expect(response.status).toBe(400);
      expect(mocks.models.mock.calls[0][0].where).toMatchObject({
        selected: true, channel: { is: accessibleChannelWhere("owner") },
      });
      expect((await response.json()).message).toContain("模型");
      expect(mocks.update).not.toHaveBeenCalled();
    },
  );

  it("saves the canonical lip-sync route alongside unrelated overrides and returns the refreshed config", async () => {
    const updated = { lipSyncModel: "channel::lip", capabilityOverrides: { ...existing.capabilityOverrides, lipSyncModel: "channel::lip" } };
    mocks.project.mockResolvedValueOnce({ config: existing }).mockResolvedValueOnce({ config: updated });
    const response = await patch({ lipSyncModel: "lip-row", episodeTargetDurationSeconds: 60 });
    expect(response.status).toBe(200);
    expect(mocks.update).toHaveBeenCalledWith({
      where: { projectId }, data: expect.objectContaining({ episodeTargetDurationSeconds: 60 }),
    });
    const { data } = mocks.update.mock.calls[0][0];
    expect(data).not.toHaveProperty("lipSyncModel");
    expect(JSON.parse(data.capabilityOverridesJson)).toEqual(updated.capabilityOverrides);
    expect((await response.json()).config).toEqual(updated);
  });

  it.each([
    [{ lipSyncModel: null }, { video: { duration: "6s" } }],
    [{ capabilityOverrides: { audio: { rate: 1 } } }, { audio: { rate: 1 }, lipSyncModel: "old::lip" }],
    [{ capabilityOverrides: null }, { lipSyncModel: "old::lip" }],
    [{ capabilityOverrides: null, lipSyncModel: null }, null],
  ])("changes only the requested override fields (%j)", async (body, expected) => {
    expect((await patch(body)).status).toBe(200);
    const stored = mocks.update.mock.calls[0][0].data.capabilityOverridesJson;
    if (expected === null) expect(stored).toBeNull();
    else expect(JSON.parse(stored)).toEqual(expected);
    expect(mocks.models).not.toHaveBeenCalled();
  });

  it("stores SQL null after clearing the last model override", async () => {
    mocks.project.mockResolvedValue({ config: { lipSyncModel: "old::lip", capabilityOverrides: { lipSyncModel: "old::lip" } } });
    expect((await patch({ lipSyncModel: null })).status).toBe(200);
    expect(mocks.update.mock.calls[0][0].data.capabilityOverridesJson).toBeNull();
  });

  it("leaves all overrides untouched when editing unrelated settings", async () => {
    expect((await patch({ videoRatio: "9:16" })).status).toBe(200);
    expect(mocks.update.mock.calls[0][0].data).not.toHaveProperty("capabilityOverridesJson");
  });
});
