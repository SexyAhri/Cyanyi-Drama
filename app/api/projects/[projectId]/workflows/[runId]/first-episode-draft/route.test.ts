import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ findFirst: vi.fn(), findMany: vi.fn() }));
vi.mock("@/lib/server/prisma", () => ({ prisma: { workflowArtifact: db } }));
vi.mock("@/lib/server/auth", () => ({
  ensureAnonymousUser: async () => ({ user: { id: "owner" }, sessionId: null }),
  attachSessionCookie: (response: Response) => response,
}));

import { findFirstEpisodeDraftRuns } from "@/lib/workflow/first-episode-draft";
import { GET } from "./route";

const getDraft = () => GET(new Request("http://localhost/?userId=forged&runId=forged"), {
  params: Promise.resolve({ projectId: "project", runId: "run" }),
});

const scope = {
  artifactType: "story-package.phase",
  runId: "run",
  run: {
    userId: "owner",
    projectId: "project",
    project: { userId: "owner" },
    workflowType: "story-package-generation",
    status: "failed",
  },
  step: { runId: "run", stepType: "generate_story_package" },
  payload: { path: ["data", "firstEpisode", "scenes", "0", "sceneNumber"], equals: 1 },
};

describe("first episode draft recovery", () => {
  beforeEach(() => vi.clearAllMocks());

  it("scopes draft access and returns only plain script text in the saved order", async () => {
    db.findFirst.mockResolvedValue({
      payload: {
        input: "private input",
        trace: { prompt: "private prompt" },
        data: {
          firstEpisode: {
            title: "末班车",
            synopsis: "not part of the script",
            scenes: [
              {
                sceneNumber: 1, heading: "车站", action: "车门关上。", imagePrompt: "private",
                dialogue: [
                  { speaker: "乙", line: "等等！" },
                  { speaker: "甲", line: "谁？" },
                  { speaker: "乙", line: "等等！" },
                ],
              },
              { sceneNumber: 2, heading: "车厢", action: "灯灭了。", dialogue: [] },
            ],
          },
        },
      },
    });
    const response = await getDraft();
    expect(db.findFirst).toHaveBeenCalledWith({
      where: scope, orderBy: { createdAt: "desc" }, select: { payload: true },
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/plain");
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(await response.text()).toBe(
      "末班车\n\n1. 车站\n车门关上。\n乙：等等！\n甲：谁？\n乙：等等！\n\n2. 车厢\n灯灭了。",
    );
  });

  it.each([null, { payload: { data: { firstEpisode: { scenes: [] } }, trace: "private" } }])(
    "keeps missing, inaccessible and unusable drafts private",
    async (artifact) => {
      db.findFirst.mockResolvedValue(artifact);
      const response = await getDraft();
      expect(response.status).toBe(404);
      expect(await response.text()).toBe("");
    },
  );

  it("checks failed packages in one query without selecting any artifact payload", async () => {
    const runs = [
      { id: "active", workflowType: "story-package-generation", status: "running" },
      { id: "other", workflowType: "original-episode-generation", status: "failed" },
    ];
    expect(await findFirstEpisodeDraftRuns("owner", "project", runs)).toEqual(new Set());
    expect(db.findMany).not.toHaveBeenCalled();
    db.findMany.mockResolvedValue([{ runId: "run" }]);
    for (const id of ["run", "no-draft"])
      runs.push({ id, workflowType: "story-package-generation", status: "failed" });
    const matches = await findFirstEpisodeDraftRuns("owner", "project", runs);
    const runId = { in: ["run", "no-draft"] };
    expect(db.findMany).toHaveBeenCalledWith({
      where: { ...scope, runId, step: { ...scope.step, runId } },
      select: { runId: true },
    });
    expect(matches).toEqual(new Set(["run"]));
  });
});
