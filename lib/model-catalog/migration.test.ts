import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  bindings: vi.fn(), prices: vi.fn(), transaction: vi.fn(), lock: vi.fn(), upsert: vi.fn(),
}));
vi.mock("@/lib/server/prisma", () => ({
  prisma: { providerModel: { findMany: mocks.bindings }, modelPrice: { findMany: mocks.prices }, $transaction: mocks.transaction },
}));

import { applyCatalogMigration, previewCatalogMigration } from "./migration";

const binding = { id: "binding", modelId: "image-model", channelId: "channel", channel: { name: "Studio", providerKey: "provider" }, modelType: "image", capabilitiesJson: "{}" };
const base = { provider: "provider", model: "image-model", capability: "image", unit: "image", unitPrice: "0.23", active: true, specKey: "default" };
const spec = { ...base, unitPrice: "0.49", specKey: "resolution=2k" };

describe("catalog migration of channel price specifications", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.bindings.mockResolvedValue([binding]);
  });

  it.each([true, false])("keeps specific rates out of the default and asks for review when active=%s", async active => {
    mocks.prices.mockResolvedValue([base, { ...spec, active }]);
    const preview = await previewCatalogMigration();
    expect(preview.entries[0]).toMatchObject({
      safeToApply: false,
      schemes: [{ issue: "legacy_specs_require_review", rates: [{ unit: "image", unitPrice: "0.23" }] }],
    });
    expect(await applyCatalogMigration(preview.stateHash)).toMatchObject({ applied: 0, pending: preview.entries });
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it("keeps other providers' specs and superseded default units separate", async () => {
    mocks.prices.mockResolvedValue([base, { ...base, unit: "request", active: false }, { ...spec, provider: "other" }]);
    expect((await previewCatalogMigration()).entries[0].safeToApply).toBe(true);
  });

  it("checks for new disabled specs again inside the locked transaction", async () => {
    mocks.prices.mockResolvedValue([base]);
    const preview = await previewCatalogMigration();
    const currentPrices = vi.fn().mockResolvedValue([base, { ...spec, active: false }]);
    mocks.transaction.mockImplementation(run => run({
      providerModel: { findMany: mocks.bindings }, modelPrice: { findMany: currentPrices },
      $queryRaw: mocks.lock, catalogModel: { upsert: mocks.upsert },
    }));
    await expect(applyCatalogMigration(preview.stateHash)).rejects.toMatchObject({ status: 409 });
    expect(mocks.lock).toHaveBeenCalledBefore(currentPrices);
    expect(currentPrices).toHaveBeenCalledWith({ where: { provider: base.provider, model: base.model } });
    expect(mocks.upsert).not.toHaveBeenCalled();
  });
});
