import { Prisma } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AdminRequiredError } from "@/lib/server/auth";
import { GET, POST, PUT } from "./route";

const db = vi.hoisted(() => ({
  admin: vi.fn(), choices: vi.fn(), directory: vi.fn(), model: vi.fn(), prices: vi.fn(), settings: vi.fn(),
  add: vi.fn(), bind: vi.fn(), scheme: vi.fn(), version: vi.fn(), revision: vi.fn(),
}));
vi.mock("@/lib/server/auth", () => ({ AdminRequiredError: class extends Error {}, requireAdmin: db.admin }));
vi.mock("@/lib/server/prisma", () => {
  const tx = {
    providerModel: { findMany: db.choices, updateMany: db.bind },
    catalogModel: { findMany: db.directory, findUnique: db.model, create: db.add },
    modelPrice: { findMany: db.prices }, modelPricingSettings: { findUnique: db.settings },
    catalogPriceScheme: { findMany: async () => [], upsert: db.scheme, updateMany: db.version },
    catalogPriceRevision: { create: db.revision },
  };
  return { prisma: { ...tx, $transaction: (run: (tx: unknown) => unknown) => run(tx) } };
});

const row = {
  id: "up", modelId: "art-v3", modelType: "image", selected: true, channelId: "ch",
  channel: { name: "source", providerKey: "upstream", enabled: true, group: null },
  capabilitiesJson: '{"modalities":["image"],"private":"hidden"}', catalogModelId: null, bindingVersion: 3,
};
const model = { id: "catalog", key: "art", name: "艺术", enabled: true, capabilities: ["image"], version: 2, _count: { bindings: 0 }, priceSchemes: [] };
const rate = { id: "p", provider: "upstream", model: "art-v3", capability: "image", specKey: "default", active: true, unit: "image", unitPrice: new Prisma.Decimal("0.35") };
const bind = { action: "bind", catalogModelId: model.id, bindingIds: [row.id] };
const request = (body: unknown) => new Request("http://localhost/api/admin/model-bindings", { method: "POST", body: JSON.stringify(body) });

describe("directory binding administration", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    db.admin.mockResolvedValue({ id: "manager" });
    db.choices.mockResolvedValue([row]);
    db.directory.mockResolvedValue([model]);
    db.model.mockResolvedValue(model);
    db.prices.mockResolvedValue([rate]);
    db.settings.mockResolvedValue({ multiplier: new Prisma.Decimal("1.5") });
    db.bind.mockResolvedValue({ count: 1 });
    db.scheme.mockResolvedValue({ id: "scheme" });
    db.version.mockResolvedValue({ count: 1 });
    db.revision.mockResolvedValue({ version: 1 });
  });

  it("checks administrative access before reading a body or listing any supplier data", async () => {
    db.admin.mockRejectedValue(new AdminRequiredError());
    const req = request(bind);
    expect((await GET()).status).toBe(403);
    expect((await POST(req)).status).toBe(403);
    expect((await PUT(req)).status).toBe(403);
    expect(req.bodyUsed).toBe(false);
    expect(db.choices).not.toHaveBeenCalled();
  });

  it("returns only manageable selected models or existing bindings, never channel secrets or templates", async () => {
    const data = await (await GET()).json();
    expect(data.choices[0]).toMatchObject({ upstream: "art-v3", channelName: "source", capabilities: ["image"] });
    expect(JSON.stringify(data)).not.toMatch(/hidden|capabilitiesJson|providerKey/);
    expect(db.choices.mock.calls[0][0].where).toMatchObject({
      channel: { OR: [{ scope: "SYSTEM" }, { scope: "USER", userId: "manager" }] },
      OR: [{ selected: true }, { catalogModelId: { not: null } }],
    });
  });

  it("copies an original base once without the global factor, retaining zero and inactive schemes", async () => {
    db.prices.mockResolvedValue([{ ...rate, active: false, unitPrice: new Prisma.Decimal(0) }]);
    const preview = await (await POST(request(bind))).json();
    expect(preview.channels[0].canCopy).toBe(true);
    expect(db.bind).not.toHaveBeenCalled();
    const result = await PUT(request({ ...bind, revision: preview.revision, copyFrom: row.id }));
    expect(result.status).toBe(200);
    expect(db.revision).toHaveBeenCalledWith({ data: { active: false, rates: [{ unit: "image", unitPrice: "0" }], schemeId: "scheme", version: 1 } });
    expect(db.bind.mock.calls[0][0].data).toEqual({ catalogModelId: "catalog", bindingVersion: { increment: 1 } });
    expect(db.bind.mock.calls[0][0].where.OR).toEqual([{ id: "up", bindingVersion: 3, catalogModelId: null, selected: true }]);
  });

  it("requires a fresh preview on rate, group or binding change, even when the catalog is unchanged", async () => {
    const { revision } = await (await POST(request(bind))).json();
    const body = { ...bind, revision, copyFrom: null };
    db.prices.mockResolvedValueOnce([{ ...rate, unitPrice: new Prisma.Decimal("0.25") }]);
    expect((await PUT(request(body))).status).toBe(409);
    db.choices.mockResolvedValueOnce([{ ...row, channel: { ...row.channel, group: { id: "different", multiplier: new Prisma.Decimal(2) } } }]);
    expect((await PUT(request(body))).status).toBe(409);
    db.choices.mockResolvedValueOnce([{ ...row, bindingVersion: 4 }]);
    expect((await PUT(request(body))).status).toBe(409);
    expect(db.bind).not.toHaveBeenCalled();
  });

  it("never overwrites a shared plan or takes over another target, and rejects mismatched capabilities", async () => {
    db.model.mockResolvedValue({ ...model, _count: { bindings: 1 } });
    const preview = await (await POST(request(bind))).json();
    expect(preview.channels[0].canCopy).toBe(false);
    expect((await PUT(request({ ...bind, revision: preview.revision, copyFrom: row.id }))).status).toBe(409);
    expect(db.choices.mock.calls[0][0].where).toMatchObject({ catalogModelId: null, selected: true });
    db.model.mockResolvedValue({ ...model, capabilities: ["text"] });
    expect((await POST(request(bind))).status).toBe(400);
    expect((await POST(request({ ...bind, bindingIds: ["up", "hidden"] }))).status).toBe(409);
    expect(db.bind).not.toHaveBeenCalled();
  });

  it("derives capabilities on import and checks the existing key instead of duplicating it", async () => {
    const input = { action: "bind", bindingIds: ["up"], create: { key: "art", name: "艺术" } };
    expect((await POST(request(input))).status).toBe(409);
    db.model.mockResolvedValue(null);
    db.add.mockResolvedValue({ id: "created" });
    const { revision } = await (await POST(request(input))).json();
    expect((await PUT(request({ ...input, revision, copyFrom: null }))).status).toBe(200);
    expect(db.add.mock.calls[0][0].data).toEqual({ ...input.create, enabled: true, capabilities: ["image"] });
    expect(db.bind.mock.calls[0][0].data.catalogModelId).toBe("created");
  });

  it("unbinds an inactive model without altering the original price", async () => {
    db.model.mockResolvedValue({ ...model, enabled: false });
    db.choices.mockResolvedValue([{ ...row, selected: false, catalogModelId: model.id }]);
    const input = { ...bind, action: "unbind" };
    const { revision } = await (await POST(request(input))).json();
    expect((await PUT(request({ ...input, revision, copyFrom: null }))).status).toBe(200);
    expect(db.bind.mock.calls[0][0].data.catalogModelId).toBeNull();
    expect(db.revision).not.toHaveBeenCalled();
  });
});
