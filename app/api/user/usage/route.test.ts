import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ current: vi.fn(), list: vi.fn() }));
vi.mock("@/lib/server/auth", () => ({ getCurrentUser: mocks.current }));
vi.mock("@/lib/billing/usage-records-store", () => ({ listUsageRecords: mocks.list }));
import { GET } from "./route";

describe("personal model usage route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.current.mockResolvedValue({ id: "current-user" });
    mocks.list.mockResolvedValue({ costs: [], summary: { count: 0, cost: "0" } });
  });
  it("always passes the session identity, never a requested user identity", async () => {
    const response = await GET(new Request("http://localhost/api/user/usage?userId=someone-else&page=2"));
    expect(response.status).toBe(200);
    expect(mocks.list).toHaveBeenCalledWith(expect.any(URLSearchParams), "current-user");
    expect(response.headers.has("set-cookie")).toBe(false);
  });
  it("does not replace an expired session with an empty account", async () => {
    mocks.current.mockResolvedValue(null);
    const response = await GET(new Request("http://localhost/api/user/usage"));
    expect(response.status).toBe(401);
    expect(response.headers.has("set-cookie")).toBe(false);
    expect(mocks.list).not.toHaveBeenCalled();
  });
  it("keeps an existing anonymous session scoped to its own records", async () => {
    mocks.current.mockResolvedValue({ id: "existing", anonymous: true });
    const response = await GET(new Request("http://localhost/api/user/usage?projectId=p1"));
    expect(response.status).toBe(200);
    expect(mocks.list).toHaveBeenCalledWith(new URLSearchParams("projectId=p1"), "existing");
  });
});
