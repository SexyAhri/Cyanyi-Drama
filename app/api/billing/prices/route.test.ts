import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ admin: vi.fn(), save: vi.fn(), disable: vi.fn(), upsert: vi.fn() }));
vi.mock("@/lib/model-catalog/service", () => ({ assertLegacyPriceWritable: vi.fn(async () => undefined), disableCatalogPrice: vi.fn(), saveCatalogPrice: vi.fn() }));
vi.mock("@/lib/server/auth", () => ({
  requireAdmin: mocks.admin,
  AdminRequiredError: class AdminRequiredError extends Error {},
  attachSessionCookie: (response: Response) => response,
  ensureAnonymousUser: vi.fn(),
}));
vi.mock("@/lib/server/prisma", () => ({ prisma: { modelPricingSettings: { upsert: mocks.upsert } } }));
vi.mock("@/lib/billing/transaction", () => ({ billingTransaction: (fn: (tx: unknown) => unknown) => fn({ modelPrice: { updateMany: mocks.disable } }) }));
vi.mock("@/lib/billing/service", async () => {
  const { validatePricePlan } = await import("@/lib/billing/pricing-contract");
  const { BillingError } = await import("@/lib/billing/errors");
  return { disableModelPricePlan: mocks.disable, saveModelPricePlan: async (input: { capability: string; rates: Array<{ unit: string; unitPrice: string }> }) => {
    try { validatePricePlan(input.capability, input.rates); } catch (error) { throw new BillingError(String(error)); }
    return mocks.save(input);
  } };
});
import { AdminRequiredError } from "@/lib/server/auth";
import { DELETE, PATCH, PUT } from "./route";

const rates = ["1m_input_tokens", "1m_output_tokens", "1m_cached_input_tokens"].map(unit => ({ unit, unitPrice: "0" }));
const put = (value: unknown) => PUT(new Request("http://localhost/api/billing/prices", { method: "PUT", body: JSON.stringify(value) }));
beforeEach(() => { vi.clearAllMocks(); mocks.admin.mockResolvedValue({ id: "admin" }); mocks.save.mockResolvedValue(rates); });

describe("model price plan API", () => {
  it("checks admin before parsing or writing prices for either mutation", async () => {
    mocks.admin.mockRejectedValue(new AdminRequiredError());
    const request = new Request("http://localhost/api/billing/prices", { method: "PUT", body: "invalid json" });
    expect((await PUT(request)).status).toBe(403);
    expect((await PATCH(request)).status).toBe(403);
    expect(request.bodyUsed).toBe(false);
    expect(mocks.upsert).not.toHaveBeenCalled();
    expect((await DELETE(new Request("http://localhost/api/billing/prices?id=p"))).status).toBe(403);
    expect(mocks.save).not.toHaveBeenCalled(); expect(mocks.disable).not.toHaveBeenCalled();
  });
  it("saves the complete explicit-zero token plan in one service call", async () => {
    const body = { provider: "custom", model: "fixture", capability: "text", rates };
    expect((await put(body)).status).toBe(200);
    expect(mocks.save).toHaveBeenCalledExactlyOnceWith(body);
  });
  it("rejects incomplete, mixed and malformed plans before saving", async () => {
    for (const invalid of [null, [], "not an object"]) expect((await put(invalid)).status).toBe(400);
    for (const invalid of [[], rates.slice(0, 2), [...rates, { unit: "request", unitPrice: 1 }], [{ unit: "request" }]]) {
      expect((await put({ provider: "custom", model: "fixture", capability: "text", rates: invalid })).status).toBe(400);
    }
    expect(mocks.save).not.toHaveBeenCalled();
  });
  it("returns 400 for an empty or truncated JSON request without writing prices", async () => {
    for (const body of ["", '{"rates":']) {
      const response = await PUT(new Request("http://localhost/api/billing/prices", { method: "PUT", body }));
      expect(response.status).toBe(400);
    }
    expect(mocks.save).not.toHaveBeenCalled();
  });
  it("deactivates the entire plan without deleting historical rows", async () => {
    expect((await DELETE(new Request("http://localhost/api/billing/prices?provider=custom&model=fixture&capability=text"))).status).toBe(200);
    expect(mocks.disable).toHaveBeenCalledExactlyOnceWith("custom", "fixture", "text", "default");
  });
  it("targets only the specified media scheme on save and disable", async () => {
    const identity = { provider: "custom", model: "fixture", capability: "video", specKey: "resolution=1080p" };
    const body = { ...identity, rates: [{ unit: "second", unitPrice: "0.3" }] };
    expect((await put(body)).status).toBe(200);
    expect(mocks.save).toHaveBeenCalledWith(body);
    await DELETE(new Request("http://localhost/api/billing/prices?" + new URLSearchParams(identity)));
    expect(mocks.disable).toHaveBeenCalledWith("custom", "fixture", "video", "resolution=1080p");
  });
  it("accepts explicit free mode and rejects malformed multipliers without touching pricing", async () => {
    const update = (multiplier: unknown) => PATCH(new Request("http://localhost", { method: "PATCH", body: JSON.stringify({ multiplier }) }));
    mocks.upsert.mockImplementation(async ({ update }) => update);
    for (const value of [null, {}, false, "", " ", -1, "NaN", "1e8", "1000.1", "0.1234567"]) {
      expect((await update(value)).status).toBe(400);
    }
    expect(mocks.upsert).not.toHaveBeenCalled();
    for (const value of [0, "0.012345", "1", 1000]) expect(await (await update(value)).json()).toEqual({ multiplier: String(value) });
  });
});
