import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  current: vi.fn(),
  config: vi.fn(),
  list: vi.fn(),
  create: vi.fn(),
}));
vi.mock("@/lib/server/auth", () => ({ getCurrentUser: mocks.current }));
vi.mock("@/lib/billing/epay", () => ({
  getTopupConfiguration: mocks.config,
  listPaymentOrders: mocks.list,
  createEpayOrder: mocks.create,
}));
vi.mock("@/lib/billing/service", () => ({ BillingError: class extends Error {} }));

import { GET, POST } from "./route";

const url = "http://localhost/api/billing/topup?userId=other";
const post = (amount: unknown) => POST(new Request(url, {
  method: "POST",
  body: JSON.stringify({ amount, paymentMethod: "wxpay", userId: "other" }),
}));

describe("personal top-up orders", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.current.mockResolvedValue({ id: "owner", anonymous: false });
    mocks.config.mockResolvedValue({ enabled: true });
    mocks.list.mockResolvedValue([]);
    mocks.create.mockResolvedValue({ paymentUrl: "https://example.invalid/pay" });
  });

  it.each([null, { id: "guest", anonymous: true }])("requires a signed-in account for listing and creating orders", async user => {
    mocks.current.mockResolvedValue(user);
    expect((await GET(new Request(url))).status).toBe(401);
    expect((await post("1.23")).status).toBe(401);
    expect(mocks.list).not.toHaveBeenCalled();
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("lists the current account's own orders", async () => {
    const response = await GET(new Request(url));
    expect(mocks.list).toHaveBeenCalledWith("owner", 20);
    expect(await response.json()).toEqual({ config: { enabled: true }, orders: [] });
  });

  it.each(["1.001", "0.0001", 1.239, "1.23001", "abc", null])("rejects amounts the gateway cannot represent exactly (%s)", async amount => {
    const response = await post(amount);
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ message: "TOPUP_AMOUNT_INVALID" });
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it.each(["1.23", "1.2300", 1, 1.2])("accepts whole cents under the session identity only (%s)", async amount => {
    expect((await post(amount)).status).toBe(201);
    expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({
      userId: "owner", amount: String(amount), paymentMethod: "wxpay",
    }));
  });
});
