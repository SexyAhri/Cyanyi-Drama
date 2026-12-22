import { beforeEach, describe, expect, it, vi } from "vitest";
import { Prisma } from "@prisma/client";
const mocks = vi.hoisted(() => ({ first: vi.fn(), many: vi.fn(), prices: vi.fn(), settings: vi.fn(), transaction: vi.fn() }));
vi.mock("@/lib/server/prisma", () => ({ prisma: { channel: { findFirst: mocks.first, findMany: mocks.many }, modelPrice: { findMany: mocks.prices }, modelPricingSettings: { findUnique: mocks.settings }, $transaction: mocks.transaction } }));
import { billingSnapshotExecution, captureBillingSnapshotSet, resolveBillingModel } from "./resolver";
import { withModelBilling } from "@/lib/billing/context";
import { billingSnapshotSchema, type BillingModelSnapshot } from "./contract";
import { listConfiguredPrices } from "./binding-prices";

const rates = [{ unit: "request", unitPrice: "0.25" }];
const channel = (id: string, upstream = `upstream-${id}`) => ({ id, providerKey: `provider-${id}`, protocol: "openai-compatible", baseUrl: `https://${id}.invalid/v1`, models: [{
  id: `binding-${id}`, modelId: upstream, bindingVersion: 1, modelType: "llm", capabilitiesJson: '{"modalities":["text"]}', catalogModelId: "canonical",
  catalogModel: { id: "canonical", key: "story-v1", name: "Story", enabled: true, capabilities: ["text"], priceSchemes: [{ id: "scheme", capability: "text", specKey: "default", active: true, version: 1,
    revisions: [{ version: 1, active: true, rates }] }] },
}] });
beforeEach(() => {
  vi.clearAllMocks();
  mocks.first.mockResolvedValue(channel("a")); mocks.many.mockResolvedValue([channel("a"), channel("b"), channel("c")]);
  mocks.settings.mockResolvedValue(null);
  mocks.prices.mockResolvedValue([{ specKey: "default", active: true, unit: "request", unitPrice: new Prisma.Decimal("9") }]);
  mocks.transaction.mockImplementation(callback => callback({ channel: { findMany: mocks.many }, modelPrice: { findMany: mocks.prices }, modelPricingSettings: { findUnique: mocks.settings } }));
});

describe("canonical model resolution and frozen pricing", () => {
  it("charges shared aliases once per group, while retaining the quoted group after moving channels", async () => {
    const group = (id: string, multiplier: string) => ({ id, name: id, multiplier: new Prisma.Decimal(multiplier), enabled: true, restricted: false, sortOrder: 0 });
    const channels = [
      { ...channel("a"), group: group("standard", "1") },
      { ...channel("b"), group: group("studio", "0.8") },
      { ...channel("c"), group: group("studio", "0.8") },
      { ...channel("d"), group: group("trial", "0") },
    ];
    mocks.settings.mockResolvedValue({ multiplier: new Prisma.Decimal("1.2") });
    mocks.many.mockResolvedValue(channels);
    const user = { id: "owner", role: "USER", anonymous: false };
    const result = await listConfiguredPrices(user);
    expect(result.prices.map(p => [p.channelGroup?.id, p.channelIds, p.unitPrice])).toEqual([
      ["standard", ["a"], "0.3"], ["studio", ["b", "c"], "0.24"], ["trial", ["d"], "0"],
    ]);
    expect(new Set(result.prices.map(p => p.id)).size).toBe(3);
    const snapshots = await captureBillingSnapshotSet(user.id);
    mocks.settings.mockResolvedValue({ multiplier: new Prisma.Decimal(4) });
    mocks.first.mockResolvedValue({ ...channels[1], group: group("moved", "2") });
    const request = { userId: user.id, channelId: "b", model: "upstream-b", capability: "text" };
    expect(await resolveBillingModel(request)).toMatchObject({ rates: [{ unitPrice: "2" }] });
    expect(await resolveBillingModel({ ...request, snapshots })).toMatchObject({
      globalMultiplier: "1.2", channelGroup: { id: "studio", multiplier: "0.8" }, rates: [{ unitPrice: "0.24" }],
    });
    mocks.first.mockResolvedValue(null);
    await expect(resolveBillingModel({ ...request, snapshots })).rejects.toMatchObject({ status: 403 });
  });
  function videoChannel() {
    const base = channel("a", "grok-imagine-video");
    return { ...base, models: [{ ...base.models[0], modelType: "video", capabilitiesJson: "{}", catalogModelId: null, catalogModel: null }] };
  }
  const media = { userId: "owner", channelId: "a", model: "grok-imagine-video", capability: "video", parameters: { resolution: "480P" } };
  const videoPrice = { id: "manual", provider: "provider-a", model: media.model, capability: media.capability,
    specKey: "default", unit: "second", unitPrice: new Prisma.Decimal("0.6"), active: true };
  it("applies presets and multiplier once across quotes, workflow capture and late execution", async () => {
    mocks.many.mockResolvedValue([videoChannel()]);
    mocks.first.mockResolvedValue(videoChannel());
    mocks.prices.mockResolvedValue([]);
    mocks.settings.mockResolvedValue({ multiplier: new Prisma.Decimal("0.5") });
    const snapshots = await captureBillingSnapshotSet("owner");
    expect(snapshots.models).toHaveLength(3);
    expect(mocks.settings).toHaveBeenCalledTimes(1);
    expect(await resolveBillingModel(media)).toMatchObject({ specKey: "resolution=480p", rates: [{ unitPrice: "0.175" }] });
    mocks.settings.mockResolvedValue({ multiplier: new Prisma.Decimal(0) });
    expect((await resolveBillingModel(media)).rates[0].unitPrice).toBe("0");
    expect((await resolveBillingModel({ ...media, snapshots })).rates[0].unitPrice).toBe("0.175");
    expect((await resolveBillingModel({ ...media, snapshots, parameters: {} })).rates[0].unitPrice).toBe("0.245");
  });
  it("protects manual defaults including zero, keeps manual specs independent, and blocks disabled overrides", async () => {
    mocks.first.mockResolvedValue(videoChannel());
    mocks.prices.mockResolvedValue([videoPrice]);
    expect(await resolveBillingModel(media)).toMatchObject({ specKey: "default", rates: [{ unitPrice: "0.6" }] });
    mocks.prices.mockResolvedValue([{ ...videoPrice, unitPrice: new Prisma.Decimal(0) }]);
    expect((await resolveBillingModel(media)).rates[0].unitPrice).toBe("0");
    mocks.prices.mockResolvedValue([videoPrice, { ...videoPrice, specKey: "resolution=480p", active: false }]);
    await expect(resolveBillingModel(media)).rejects.toMatchObject({ status: 400 });
    expect((await resolveBillingModel({ ...media, parameters: {} })).rates[0].unitPrice).toBe("0.6");
    mocks.prices.mockResolvedValue([{ ...videoPrice, active: false }]);
    await expect(resolveBillingModel(media)).rejects.toMatchObject({ status: 400 });
  });
  it("does not let automatic quality sub-tiers bypass a manual resolution price or opt-out", async () => {
    const input = { ...media, model: "grok-imagine-image-2.0", capability: "image", parameters: { resolution: "2K", quality: "medium" } };
    const image = videoChannel();
    Object.assign(image.models[0], { modelId: input.model, modelType: "image" });
    mocks.first.mockResolvedValue(image);
    const price = { ...videoPrice, model: input.model, capability: input.capability, specKey: "resolution=2k", unit: "image" };
    mocks.prices.mockResolvedValue([price]);
    expect((await resolveBillingModel(input)).rates[0].unitPrice).toBe("0.6");
    mocks.prices.mockResolvedValue([{ ...price, active: false }]);
    await expect(resolveBillingModel(input)).rejects.toMatchObject({ status: 400 });
    expect((await resolveBillingModel({ ...input, parameters: { resolution: "1k", quality: "medium" } })).rates[0].unitPrice).toBe("0.42");
  });
  it("deduplicates bindings, drops stale prices and exposes only effective prices to creators", async () => {
    mocks.many.mockResolvedValue([videoChannel(), videoChannel()]);
    mocks.prices.mockResolvedValue([videoPrice, { ...videoPrice, model: "deleted" }]);
    mocks.settings.mockResolvedValue({ multiplier: new Prisma.Decimal(2) });
    const admin = await listConfiguredPrices({ id: "admin", role: "ADMIN", anonymous: false });
    expect(admin).toMatchObject({ multiplier: "2", prices: [{ model: media.model, unitPrice: "1.2", baseUnitPrice: "0.6", preset: false }] });
    const creator = await listConfiguredPrices({ id: "user", role: "USER", anonymous: false });
    expect(creator.prices).toHaveLength(1);
    expect(creator.prices[0].unitPrice).toBe("1.2");
    expect(creator.prices[0].baseUnitPrice).toBeUndefined();
    expect(creator.multiplier).toBeUndefined();
    mocks.many.mockResolvedValue([]);
    mocks.first.mockResolvedValue(null);
    expect((await listConfiguredPrices({ id: "admin", role: "ADMIN", anonymous: false })).prices).toEqual([]);
    mocks.prices.mockResolvedValue([]);
    await expect(resolveBillingModel({ ...media, channelId: undefined, provider: "provider-a" })).rejects.toMatchObject({ status: 400 });
  });
  it("resolves a catalog preset by its stable key, without using a differently priced upstream alias", async () => {
    const value = channel("a", "deepseek-v4-pro");
    const catalog = value.models[0].catalogModel;
    catalog.key = "deepseek-v4.1-flash";
    catalog.priceSchemes = [];
    mocks.first.mockResolvedValue(value);
    mocks.settings.mockResolvedValue({ multiplier: new Prisma.Decimal("1.5") });
    const input = { userId: "owner", channelId: "a", model: "deepseek-v4-pro", capability: "text" };
    expect((await resolveBillingModel(input)).rates.map(rate => rate.unitPrice)).toEqual(["3", "12", "0.06"]);
    catalog.enabled = false;
    await expect(resolveBillingModel(input)).rejects.toMatchObject({ status: 400 });
  });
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
  it("does not quote a manual price when all configured channels are hidden", async () => {
    mocks.many.mockResolvedValue([]);
    const input = { userId: "owner", provider: "provider-a", model: "upstream-a", capability: "text" };
    await expect(resolveBillingModel(input)).rejects.toMatchObject({ status: 403 });
    expect(mocks.prices).not.toHaveBeenCalled();
    mocks.first.mockResolvedValue(null);
    expect(await resolveBillingModel(input)).toMatchObject({ mode: "legacy", rates: [{ unitPrice: "9" }] });
  });
  it("requires an explicit channel across groups in both live and frozen quotes", async () => {
    const a = channel("a", "same");
    const b = { ...channel("b", "same"), providerKey: a.providerKey, group: {
      id: "discount", name: "discount", multiplier: new Prisma.Decimal("0.8"), enabled: true, restricted: false, sortOrder: 0,
    } };
    mocks.many.mockResolvedValue([a, b]);
    const snapshots = await captureBillingSnapshotSet("owner");
    const input = { userId: "owner", provider: "provider-a", model: "same", capability: "text" };
    for (const model of ["same", "catalog:canonical"]) {
      await expect(resolveBillingModel({ ...input, model })).rejects.toMatchObject({ status: 409 });
      await expect(resolveBillingModel({ ...input, model, snapshots })).rejects.toMatchObject({ status: 409 });
      expect(await resolveBillingModel({ ...input, model, snapshots, channelId: "b" })).toMatchObject({ rates: [{ unitPrice: "0.2" }] });
    }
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
