import { beforeEach, describe, expect, it, vi } from "vitest";
import { Prisma } from "@prisma/client";
const mocks = vi.hoisted(() => ({ first: vi.fn(), many: vi.fn(), prices: vi.fn(), transaction: vi.fn() }));
vi.mock("@/lib/server/prisma", () => ({ prisma: { channel: { findFirst: mocks.first, findMany: mocks.many }, modelPrice: { findMany: mocks.prices }, $transaction: mocks.transaction } }));
import { billingSnapshotExecution, captureBillingSnapshotSet, resolveBillingModel } from "./resolver";
import { withModelBilling } from "@/lib/billing/context";
import { billingSnapshotSchema, type BillingModelSnapshot } from "./contract";

const rates = [{ unit: "request", unitPrice: "0.25" }];
const channel = (id: string, upstream = `upstream-${id}`) => ({ id, providerKey: `provider-${id}`, protocol: "openai-compatible", baseUrl: `https://${id}.invalid/v1`, models: [{
  id: `binding-${id}`, modelId: upstream, bindingVersion: 1, modelType: "llm", capabilitiesJson: '{"modalities":["text"]}', catalogModelId: "canonical",
  catalogModel: { id: "canonical", key: "story-v1", name: "Story", enabled: true, capabilities: ["text"], priceSchemes: [{ id: "scheme", capability: "text", specKey: "default", active: true, version: 1,
    revisions: [{ version: 1, active: true, rates }] }] },
}] });
beforeEach(() => {
  vi.clearAllMocks();
  mocks.first.mockResolvedValue(channel("a")); mocks.many.mockResolvedValue([channel("a"), channel("b"), channel("c")]);
  mocks.prices.mockResolvedValue([{ unit: "request", unitPrice: new Prisma.Decimal("9") }]);
  mocks.transaction.mockImplementation(callback => callback({ channel: { findMany: mocks.many }, modelPrice: { findMany: mocks.prices } }));
});

describe("canonical model resolution and frozen pricing", () => {
  it("uses one price identity across three providers and preserves upstream names", async () => {
    const snapshots = await captureBillingSnapshotSet("owner");
    expect(snapshots.models).toHaveLength(3);
    expect(new Set(snapshots.models.map(value => value.schemeId)).size).toBe(1);
    expect(snapshots.models.map(value => value.upstreamModel)).toEqual(["upstream-a", "upstream-b", "upstream-c"]);
    expect(snapshots.models.every(value => JSON.stringify(value.rates) === JSON.stringify(rates))).toBe(true);
    expect(mocks.prices).not.toHaveBeenCalled();
  });
  it("uses a repeatable database snapshot while capturing workflow prices", async () => {
    await captureBillingSnapshotSet("owner");
    expect(mocks.transaction).toHaveBeenCalledWith(expect.any(Function), { isolationLevel: "RepeatableRead" });
  });
  it("keeps a frozen price, alias, name and endpoint after current mapping and price edits", async () => {
    const snapshots = await captureBillingSnapshotSet("owner");
    mocks.first.mockResolvedValue({ id: "a" });
    const resolved = await withModelBilling({ userId: "owner", billingSnapshots: snapshots }, () => resolveBillingModel({ channelId: "a", model: "upstream-a", capability: "text" }));
    expect(resolved).toMatchObject({ catalogName: "Story", upstreamModel: "upstream-a", priceVersion: 1, rates });
    expect(billingSnapshotExecution(resolved).baseUrl).toBe("https://a.invalid/v1");
    expect(JSON.stringify(resolved)).not.toContain("https://a.invalid/v1");
    expect(mocks.prices).not.toHaveBeenCalled();
  });
  it("honors channel revocation even for a frozen request", async () => {
    const snapshots = await captureBillingSnapshotSet("owner");
    mocks.first.mockResolvedValue(null);
    await expect(resolveBillingModel({ userId: "owner", channelId: "a", model: "upstream-a", capability: "text", snapshots })).rejects.toMatchObject({ status: 403 });
  });
  it("rejects channels and models introduced after submission", async () => {
    const snapshots = await captureBillingSnapshotSet("owner");
    await expect(resolveBillingModel({ userId: "owner", channelId: "d", model: "upstream-d", capability: "text", snapshots })).rejects.toMatchObject({ status: 409 });
  });
  it("chooses the first binding that supports the required capability", async () => {
    const unavailable = channel("a"); unavailable.models[0].modelType = "image"; unavailable.models[0].capabilitiesJson = '{"modalities":["image"]}';
    mocks.many.mockResolvedValue([unavailable, channel("b")]);
    const resolved = await resolveBillingModel({ userId: "owner", model: "catalog:canonical", capability: "text" });
    expect(resolved.channelId).toBe("b");
  });
  it("does not fall back to a legacy price when canonical pricing is missing", async () => {
    const missing = channel("a"); missing.models[0].catalogModel.priceSchemes = [];
    mocks.first.mockResolvedValue(missing);
    await expect(resolveBillingModel({ userId: "owner", channelId: "a", model: "upstream-a", capability: "text" })).rejects.toMatchObject({ status: 400 });
    expect(mocks.prices).not.toHaveBeenCalled();
  });
  it("allows explicit zero rates and preserves legacy snapshot meaning", async () => {
    const snapshot: BillingModelSnapshot = { schemaVersion: 1, mode: "legacy", provider: "old", upstreamModel: "old-model", capability: "text", specKey: "default", rates: [{ unit: "request", unitPrice: "0" }] };
    expect(await resolveBillingModel({ model: "old-model", capability: "text", snapshot })).toEqual(snapshot);
    expect(mocks.prices).not.toHaveBeenCalled();
  });
  it("rejects a snapshot for a different model or capability", async () => {
    const snapshot = (await captureBillingSnapshotSet("owner")).models[0];
    await expect(resolveBillingModel({ userId: "owner", model: "other", capability: "text", snapshot })).rejects.toMatchObject({ status: 409 });
    await expect(resolveBillingModel({ userId: "owner", model: "upstream-a", capability: "image", snapshot })).rejects.toMatchObject({ status: 409 });
  });
  it("does not reinterpret an old request after a channel is mapped", async () => {
    const legacy = await resolveBillingModel({ userId: "owner", channelId: "a", model: "upstream-a", capability: "text", legacy: true });
    expect(legacy).toMatchObject({ mode: "legacy", rates: [{ unit: "request", unitPrice: "9" }] });
  });
  it("rejects unknown snapshot versions and unexpected secret fields", () => {
    expect(billingSnapshotSchema.safeParse({ schemaVersion: 9 }).success).toBe(false);
    const base = { schemaVersion: 1, mode: "legacy", provider: "x", upstreamModel: "x", capability: "text", specKey: "default", rates: [] };
    expect(billingSnapshotSchema.safeParse({ ...base, apiKey: "secret" }).success).toBe(false);
  });
  it("resolves provider-only mapped identities through shared prices and never falls back when missing", async () => {
    mocks.many.mockResolvedValue([channel("a")]);
    expect(await resolveBillingModel({ userId: "owner", provider: "provider-a", model: "upstream-a", capability: "text" }))
      .toMatchObject({ mode: "catalog", priceVersion: 1, rates });
    const missing = channel("a"); missing.models[0].catalogModel.priceSchemes = [];
    mocks.many.mockResolvedValue([missing]);
    await expect(resolveBillingModel({ userId: "owner", provider: "provider-a", model: "upstream-a", capability: "text" })).rejects.toMatchObject({ status: 400 });
    expect(mocks.prices).not.toHaveBeenCalled();
  });
  it("uses provider identity to disambiguate identical frozen upstream aliases", async () => {
    mocks.many.mockResolvedValue([channel("a", "same"), channel("b", "same")]);
    const snapshots = await captureBillingSnapshotSet("owner");
    expect(await resolveBillingModel({ userId: "owner", provider: "provider-b", model: "same", capability: "text", snapshots }))
      .toMatchObject({ channelId: "b", provider: "provider-b" });
  });
  it("does not borrow another binding's capabilities in the same channel", async () => {
    const mixed = channel("a");
    mixed.models[0].modelType = "image";
    mixed.models[0].capabilitiesJson = '{"modalities":["image"]}';
    mixed.models.push({ ...channel("b").models[0], catalogModelId: "different" });
    mocks.first.mockResolvedValue(mixed);
    await expect(resolveBillingModel({ userId: "owner", channelId: "a", model: "upstream-a", capability: "text" })).rejects.toMatchObject({ status: 403 });
    expect(mocks.prices).not.toHaveBeenCalled();
  });
  it("captures every specification and keeps its version even after a new price is saved", async () => {
    const custom = channel("a");
    custom.models[0].modelType = "image"; custom.models[0].capabilitiesJson = '{"modalities":["image"]}';
    custom.models[0].catalogModel.capabilities = ["image"];
    const scheme = { ...custom.models[0].catalogModel.priceSchemes[0], capability: "image", revisions: [{ version: 1, active: true, rates: [{ unit: "image", unitPrice: "0.5" }] }] };
    custom.models[0].catalogModel.priceSchemes = [scheme, { ...scheme, id: "hd", specKey: "resolution=1080p", revisions: [{ version: 1, active: true, rates: [{ unit: "image", unitPrice: "1.25" }] }] }];
    mocks.many.mockResolvedValue([custom]);
    const snapshots = await captureBillingSnapshotSet("owner");
    expect(snapshots.models).toHaveLength(2);
    const selected = await resolveBillingModel({ userId: "owner", model: "upstream-a", capability: "image", snapshots, parameters: { resolution: "1080p" } });
    expect(selected).toMatchObject({ schemeId: "hd", specKey: "resolution=1080p", priceVersion: 1, rates: [{ unit: "image", unitPrice: "1.25" }] });
    await expect(resolveBillingModel({ userId: "owner", model: "upstream-a", capability: "image", snapshot: selected, parameters: { resolution: "720p" } })).rejects.toMatchObject({ status: 409 });
    expect(mocks.prices).not.toHaveBeenCalled();
  });
});
