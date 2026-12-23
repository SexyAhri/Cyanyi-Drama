import { describe, expect, it, vi } from "vitest";
import { GET } from "./route";

const mocks = vi.hoisted(() => ({
  project: vi.fn(),
  tasks: vi.fn(),
  appearance: vi.fn(),
  location: vi.fn(),
  prop: vi.fn(),
  panel: vi.fn(),
}));
vi.mock("@/lib/server/auth", () => ({
  ensureAnonymousUser: async () => ({ user: { id: "viewer" } }),
  attachSessionCookie: (response: Response) => response,
}));
vi.mock("@/lib/projects/queries", () => ({ getProject: mocks.project, listEpisodes: async () => [] }));
vi.mock("@/lib/workflow/store", () => ({ listWorkflowRunSummaries: async () => [] }));
vi.mock("@/lib/media/task-store", () => ({ createDatabaseMediaTaskStore: () => ({ list: mocks.tasks }) }));
vi.mock("@/lib/studio/production-readiness", () => ({ loadProductionReadiness: async () => ({}) }));
vi.mock("@/lib/server/prisma", () => ({
  prisma: {
    novelCharacter: { findMany: async () => [] },
    characterAppearance: { findMany: mocks.appearance },
    novelLocation: { findMany: async () => [] },
    locationImage: { findMany: mocks.location },
    novelProp: { findMany: mocks.prop },
    storyboardPanel: { findMany: mocks.panel },
    voiceLine: { findMany: async () => [] },
  },
}));

const projectId = "drama";
const get = () => GET(new Request("http://localhost/api/projects/drama/data"), {
  params: Promise.resolve({ projectId }),
});

describe("project task destinations", () => {
  it("resolves only project-owned targets, using parent assets and the panel's episode", async () => {
    mocks.project.mockResolvedValue({ id: projectId });
    mocks.tasks.mockResolvedValue([
      ["character_appearance", "look"], ["location_image", "still"], ["prop", "lamp"],
      ["storyboard_panel", "shot"], ["storyboard_panel", "deleted"],
    ].map(([targetType, targetId]) => ({ id: targetId, targetType, targetId, request: { prompt: "private" } })));
    mocks.appearance.mockResolvedValue([{ id: "look", characterId: "person", character: { name: "沈雁" } }]);
    mocks.location.mockResolvedValue([{ id: "still", locationId: "car", location: { name: "客厢" } }]);
    mocks.prop.mockResolvedValue([{ id: "lamp", name: "厢灯" }]);
    mocks.panel.mockResolvedValue([{ id: "shot", panelIndex: 2, storyboard: { episodeId: "ep" } }]);

    const response = await get();
    expect(response.status).toBe(200);
    const { tasks } = await response.json();
    expect(tasks).toMatchObject([
      { displayName: "沈雁", studioTarget: { stage: "assets", assetId: "person" } },
      { displayName: "客厢", studioTarget: { stage: "assets", assetId: "car" } },
      { displayName: "厢灯", studioTarget: { stage: "assets", assetId: "lamp" } },
      { displayIndex: 3, studioTarget: { stage: "shots", panelId: "shot", episodeId: "ep" } },
      { id: "deleted" },
    ]);
    expect(tasks[4]).not.toHaveProperty("studioTarget");
    for (const task of tasks) expect(task.request).toEqual({});
    expect(mocks.appearance.mock.calls[0][0].where.character).toEqual({ projectId });
    expect(mocks.location.mock.calls[0][0].where.location).toEqual({ projectId });
    expect(mocks.prop.mock.calls[0][0].where.projectId).toBe(projectId);
    expect(mocks.panel.mock.calls[0][0].where).toEqual({ id: { in: ["shot", "deleted"] }, storyboard: { projectId } });
  });

  it("does not resolve destinations if the project is inaccessible", async () => {
    vi.clearAllMocks();
    mocks.project.mockResolvedValue(null);
    expect((await get()).status).toBe(404);
    expect(mocks.project).toHaveBeenCalledWith("viewer", projectId, { touch: false });
    expect(mocks.panel).not.toHaveBeenCalled();
  });
});
