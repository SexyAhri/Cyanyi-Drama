import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  read: vi.fn(),
  mutate: vi.fn(),
}));
vi.mock("@/lib/server/auth", () => ({
  getCurrentUser: mocks.auth,
}));
vi.mock("@/lib/production-configuration/store", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/lib/production-configuration/store")
  >()),
  readProductionConfiguration: mocks.read,
  mutateProductionConfiguration: mocks.mutate,
}));
import { ConfigurationError } from "@/lib/production-configuration/store";
import { GET, PUT } from "./route";
const request = (body: unknown) =>
  new Request("http://localhost/api/settings/production", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
const valid = {
  action: "save",
  section: "sound",
  scope: {},
  expectedRevision: 0,
  patch: { sound: { mode: "silent" } },
};
beforeEach(() => {
  vi.clearAllMocks();
  mocks.auth.mockResolvedValue({ id: "owner" });
  const values = { agents: {}, sound: { mode: "native" }, sources: [] };
  mocks.mutate.mockResolvedValue({
    draft: {},
    version: 2,
    effective: values,
    inherited: values,
  });
  mocks.read.mockResolvedValue({
    draft: {},
    version: 2,
    effective: values,
    inherited: values,
  });
});
describe("retained management API boundaries", () => {
  it("rejects expired sessions without reading or publishing a different account", async () => {
    mocks.auth.mockResolvedValue(null);
    expect((await GET(request(valid))).status).toBe(401);
    expect((await PUT(request(valid))).status).toBe(401);
    expect(mocks.read).not.toHaveBeenCalled();
    expect(mocks.mutate).not.toHaveBeenCalled();
  });
  it("uses session ownership and requires explicit section", async () => {
    expect((await PUT(request(valid))).status).toBe(200);
    expect(mocks.mutate).toHaveBeenCalledWith({ ...valid, userId: "owner" });
    expect((await PUT(request({ ...valid, section: undefined }))).status).toBe(
      400,
    );
  });
  it.each([
    { ...valid, action: "applyPreset", presetId: "old" },
    { ...valid, action: "restore", restoreVersion: 1 },
    { ...valid, action: "reset" },
    { ...valid, note: "obsolete" },
    { ...valid, userId: "other" },
    { ...valid, patch: { sound: { dialogue: true } } },
    { ...valid, patch: { sound: { mode: "silent", speechLines: [] } } },
    { ...valid, patch: { workflow: { concurrency: 8 } } },
    { ...valid, patch: { agents: {} } },
    {
      ...valid,
      section: "agents",
      scope: { projectId: "p" },
      patch: { agents: {} },
    },
    { ...valid, patch: undefined },
  ])("rejects retired or forged payloads", async (body) => {
    expect((await PUT(request(body))).status).toBe(400);
    expect(mocks.mutate).not.toHaveBeenCalled();
  });
  it("keeps ownership and conflict failures visible", async () => {
    mocks.mutate.mockRejectedValueOnce(
      new ConfigurationError("项目不存在", 404),
    );
    expect((await PUT(request(valid))).status).toBe(404);
    mocks.mutate.mockRejectedValueOnce(
      new ConfigurationError("设置已被更新", 409),
    );
    expect((await PUT(request(valid))).status).toBe(409);
  });
  it("allows editing only the selected Agent in a scoped save", async () => {
    const agentEdit = {
      ...valid,
      action: "publish",
      section: "agents",
      agentId: "studio_workflow_agent",
      patch: { agents: { studio_workflow_agent: { temperature: 0.3 } } },
    };
    expect((await PUT(request(agentEdit))).status).toBe(200);
    expect(mocks.mutate).toHaveBeenCalledWith({ ...agentEdit, userId: "owner" });
    expect((await PUT(request({ ...agentEdit, agentId: "source_notes" }))).status).toBe(400);
    expect((await PUT(request({ ...agentEdit, agentId: "unknown", patch: { agents: { unknown: {} } } }))).status).toBe(400);
    expect((await PUT(request({ ...agentEdit, patch: { agents: { studio_workflow_agent: {} } } }))).status).toBe(200);
    expect((await PUT(request({ ...valid, agentId: "studio_workflow_agent" }))).status).toBe(400);
  });
  it("reads retained configuration without legacy history or sound context", async () => {
    const response = await GET(
      new Request("http://localhost/api/settings/production?projectId=p"),
    );
    expect(response.status).toBe(200);
    expect(mocks.read).toHaveBeenCalledWith("owner", { projectId: "p" });
    expect(await response.json()).not.toHaveProperty("soundContext");
  });
});
