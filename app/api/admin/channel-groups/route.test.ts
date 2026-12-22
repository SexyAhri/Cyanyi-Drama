import { beforeEach, describe, expect, it, vi } from "vitest";
import { AdminRequiredError } from "@/lib/server/auth";
import { DELETE, GET, PATCH, PUT } from "./route";

const db = vi.hoisted(() => ({
  admin: vi.fn(), channels: vi.fn(), add: vi.fn(), find: vi.fn(), update: vi.fn(), remove: vi.fn(), users: vi.fn(),
}));
vi.mock("@/lib/server/auth", () => ({ AdminRequiredError: class extends Error {}, requireAdmin: db.admin }));
vi.mock("@/lib/server/prisma", () => ({
  prisma: {
    $transaction: (run: (tx: unknown) => Promise<unknown>) => run({
      channel: { updateMany: db.channels }, user: { count: db.users },
      channelGroup: { create: db.add, update: db.update, findUnique: db.find, deleteMany: db.remove },
    }),
  },
}));

const url = "http://localhost/api/admin/channel-groups";
const request = (method: string, body: unknown) => new Request(url, { method, body: JSON.stringify(body) });
const input = { name: "测试", sortOrder: 0, enabled: true, restricted: true, memberIds: ["a"], multiplier: "0", expectedVersion: 0 };

describe("channel group administration", () => {
  beforeEach(() => { vi.resetAllMocks(); db.admin.mockResolvedValue({ id: "admin" }); });

  it("checks admin before reading an account list or handling a write", async () => {
    db.admin.mockRejectedValue(new AdminRequiredError());
    const req = request("PUT", input);
    for (const handler of [GET, PUT, PATCH, DELETE]) expect((await handler(req)).status).toBe(403);
    expect(req.bodyUsed).toBe(false);
    expect(db.add).not.toHaveBeenCalled();
  });

  it("keeps free access restricted to the chosen registered users", async () => {
    db.users.mockResolvedValue(1);
    db.add.mockResolvedValue({ id: "new" });
    expect((await PUT(request("PUT", input))).status).toBe(200);
    const data = db.add.mock.calls[0][0].data;
    expect(data.multiplier.toFixed()).toBe("0");
    expect(data.members).toEqual({ connect: [{ id: "a" }] });
    expect(data.restricted).toBe(true);
  });

  it("rejects bad multipliers, the reserved name and empty or anonymous memberships", async () => {
    db.users.mockResolvedValue(0);
    for (const override of [{ multiplier: -1 }, { multiplier: "0.0000001" }, { name: " 默认分组 " }, { memberIds: [] }, {}]) {
      expect((await PUT(request("PUT", { ...input, ...override }))).status).toBe(400);
    }
    expect(db.add).not.toHaveBeenCalled();
  });

  it("does not partially move a stale or unauthorized selection", async () => {
    db.channels.mockResolvedValue({ count: 1 });
    const channels = [{ id: "one", groupId: "old" }, { id: "two", groupId: "old" }];
    expect((await PATCH(request("PATCH", { channels, groupId: null }))).status).toBe(409);
    expect(db.channels.mock.calls[0][0].where).toMatchObject({
      AND: [{ OR: channels }], OR: [{ scope: "SYSTEM" }, { scope: "USER", userId: "admin" }],
    });
  });

  it("checks the confirmed membership before releasing channels to the default group", async () => {
    db.find.mockResolvedValue({ version: 2, _count: { channels: 2 } });
    const remove = (channelIds: string[]) => DELETE(request("DELETE", { id: "g", expectedVersion: 2, channelIds }));
    expect((await remove(["one"])).status).toBe(409);
    expect(db.channels).not.toHaveBeenCalled();
    db.channels.mockResolvedValue({ count: 2 });
    db.remove.mockResolvedValue({ count: 1 });
    expect((await remove(["one", "two"])).status).toBe(200);
    expect(db.channels.mock.calls[0][0].data).toEqual({ groupId: null });
    expect(db.remove).toHaveBeenCalledWith({ where: { id: "g", version: 2 } });
  });
});
