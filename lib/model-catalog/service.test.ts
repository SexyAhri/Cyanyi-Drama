import { beforeEach, describe, expect, it, vi } from "vitest";
import { saveCatalogModel } from "./service";

const mock = vi.hoisted(() => ({
  current: vi.fn(), bindings: vi.fn(), update: vi.fn(), saved: vi.fn(),
}));
vi.mock("@/lib/server/prisma", () => ({ prisma: {
  $transaction: (run: (client: unknown) => Promise<unknown>) => run({
    providerModel: { findMany: mock.bindings },
    catalogModel: { findUnique: mock.current, updateMany: mock.update, findUniqueOrThrow: mock.saved },
  }),
} }));

describe("editing a catalog model with existing channels", () => {
  const model = { id: "shared", key: "shared", name: "Shared", capabilities: ["text", "image"], enabled: true };
  beforeEach(() => {
    vi.clearAllMocks();
    mock.current.mockResolvedValue({ ...model, version: 2 });
    mock.update.mockResolvedValue({ count: 1 });
    mock.saved.mockResolvedValue({ ...model, version: 3 });
  });

  it("prevents removing any billed modality, even if a binding is not currently selected", async () => {
    mock.bindings.mockResolvedValue([{ modelType: "llm", capabilitiesJson: '{"modalities":["image"]}' }]);
    for (const capability of ["text", "image"]) {
      await expect(saveCatalogModel({ ...model, expectedVersion: 2, capabilities: [capability] }))
        .rejects.toMatchObject({ status: 409 });
    }
    expect(mock.bindings).toHaveBeenCalledWith(expect.objectContaining({ where: { catalogModelId: "shared" } }));
    expect(mock.update).not.toHaveBeenCalled();
  });

  it("allows dropping unused capabilities without unbinding the existing channel", async () => {
    mock.bindings.mockResolvedValue([{ modelType: "llm", capabilitiesJson: "{}" }]);
    await saveCatalogModel({ ...model, expectedVersion: 2, capabilities: ["text"] });
    expect(mock.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: "shared", version: 2 }, data: expect.objectContaining({ capabilities: ["text"] }),
    }));
  });
});
