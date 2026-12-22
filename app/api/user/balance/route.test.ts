import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ current: vi.fn(), balance: vi.fn() }));
vi.mock("@/lib/server/auth", () => ({ getCurrentUser: mocks.current }));
vi.mock("@/lib/billing/service", () => ({ getUserBalance: mocks.balance }));
import { GET } from "./route";

describe("GET /api/user/balance", () => {
  beforeEach(() => { vi.clearAllMocks(); });

  it("returns 401 without allocating a replacement account on session expiry", async () => {
    mocks.current.mockResolvedValue(null);
    const response = await GET();
    expect(response.status).toBe(401);
    expect(response.headers.has("set-cookie")).toBe(false);
    expect(mocks.balance).not.toHaveBeenCalled();
  });

  it.each([true, false])("reads the existing session's own balance (anonymous=%s)", async anonymous => {
    mocks.current.mockResolvedValue({ id: "owner", anonymous });
    mocks.balance.mockResolvedValue({ available: "0.1201" });
    const response = await GET();
    expect(mocks.balance).toHaveBeenCalledWith("owner");
    expect(await response.json()).toEqual({ balance: { available: "0.1201" } });
  });
});
