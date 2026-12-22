import { beforeEach, describe, expect, it, vi } from "vitest";
import { Prisma } from "@prisma/client";
const mocks = vi.hoisted(() => ({ admin: vi.fn(), settings: vi.fn(), group: vi.fn() }));
vi.mock("@/lib/server/auth", () => ({ requireAdmin: mocks.admin, AdminRequiredError: class extends Error {} }));
vi.mock("@/lib/server/prisma", () => ({ prisma: { modelPricingSettings: { findUnique: mocks.settings }, channelGroup: { findUnique: mocks.group } } }));
import { AdminRequiredError } from "@/lib/server/auth";
import { POST } from "./route";

const rates = [{ unit: "1m_input_tokens", unitPrice: "2" }, { unit: "1m_output_tokens", unitPrice: "12" }, { unit: "1m_cached_input_tokens", unitPrice: "0" }];
function request(body: unknown) { return new Request("http://localhost/api/billing/prices/preview", { method: "POST", body: JSON.stringify(body) }); }
beforeEach(() => { vi.clearAllMocks(); mocks.admin.mockResolvedValue({ id: "admin" }); });
describe("server price preview", () => {
  it("uses exact decimal calculation for unsaved rates", async () => {
    const response = await POST(request({ rates, usage: { inputTokens: 2000, outputTokens: 20000, cachedInputTokens: 0 } }));
    expect(response.status).toBe(200);
    expect((await response.json()).amount).toBe("0.244000");
  });
  it("uses the saved multiplier once, even if the request supplies a different value", async () => {
    mocks.settings.mockResolvedValueOnce({ multiplier: new Prisma.Decimal("0.5") });
    const response = await POST(request({ rates, multiplier: "0", usage: { inputTokens: 2000, outputTokens: 20000, cachedInputTokens: 0 } }));
    expect((await response.json()).amount).toBe("0.122000");
  });
  it("combines stored factors once and rejects a deleted group", async () => {
    mocks.settings.mockResolvedValueOnce({ multiplier: new Prisma.Decimal("1.2") });
    mocks.group.mockResolvedValueOnce({ multiplier: new Prisma.Decimal("0.8") }).mockResolvedValueOnce(null);
    const sample = { groupId: "g", groupMultiplier: "0", rates, usage: { inputTokens: 2000, outputTokens: 20000, cachedInputTokens: 0 } };
    expect(await (await POST(request(sample))).json()).toMatchObject({ amount: "0.234240" });
    expect((await POST(request(sample))).status).toBe(409);
  });
  it("rejects non-admins before calculating", async () => {
    mocks.admin.mockRejectedValue(new AdminRequiredError());
    expect((await POST(request({}))).status).toBe(403);
  });
  it.each([
    { rates: [{ unit: "request", unitPrice: "-1" }], usage: { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0 } },
    { rates: [{ unit: "request", unitPrice: "0.0000001" }], usage: { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0 } },
    { rates, usage: { inputTokens: -1, outputTokens: 0, cachedInputTokens: 0 } },
    { rates, usage: { inputTokens: 0.5, outputTokens: 0, cachedInputTokens: 0 } },
  ])("rejects invalid rates/usage using shared save rules", async body => {
    expect((await POST(request(body))).status).toBe(400);
  });
});
