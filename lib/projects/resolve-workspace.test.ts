import { describe, expect, it, vi } from "vitest";

import { resolveWorkspaceProjectId } from "./resolve-workspace";
import { workspacePath } from "./workspace-url";

const findMany = vi.hoisted(() => vi.fn());
vi.mock("@/lib/server/prisma", () => ({ prisma: { project: { findMany } } }));

const id = "8a7b6c5d-0123-4abc-89ab-1234567890ab";
const code = workspacePath(id).split("/").at(-1)!;

describe("workspace project resolution", () => {
  it("looks up the short code within the signed-in account and returns the full ID", async () => {
    findMany.mockResolvedValueOnce([{ id }]);
    expect(await resolveWorkspaceProjectId("owner", code)).toBe(id);
    expect(findMany).toHaveBeenCalledWith({
      where: { userId: "owner", id: { startsWith: "8a7b6c5d-0123-" } },
      select: { id: true },
      take: 2,
    });
  });

  it("never guesses a project from an absent, ambiguous or non-UUID match", async () => {
    findMany.mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ id }, { id: "8a7b6c5d-0123-40ab-9100-1234567890cd" }])
      .mockResolvedValueOnce([{ id: "8a7b6c5d-0123-legacy" }]);
    expect(await resolveWorkspaceProjectId("other", code)).toBeNull();
    expect(await resolveWorkspaceProjectId("owner", code)).toBeNull();
    expect(await resolveWorkspaceProjectId("owner", code)).toBeNull();
  });

  it.each([id, "demo-project", "p-8a7b6c5d01%_"])("matches legacy path %s exactly within its account", async projectId => {
    findMany.mockResolvedValueOnce([{ id: projectId }]);
    expect(await resolveWorkspaceProjectId("owner", projectId)).toBe(projectId);
    expect(findMany).toHaveBeenLastCalledWith(expect.objectContaining({
      where: { userId: "owner", id: projectId },
    }));
  });
});
