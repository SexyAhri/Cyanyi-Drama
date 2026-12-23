import { beforeEach, describe, expect, it, vi } from "vitest";

const findFirst = vi.hoisted(() => vi.fn());
vi.mock("@/lib/server/prisma", () => ({ prisma: { workflowRun: { findFirst } } }));
vi.mock("@/lib/server/auth", () => ({
  ensureAnonymousUser: async () => ({ user: { id: "owner" }, sessionId: null }),
  attachSessionCookie: (response: Response) => response,
}));

import { GET } from "./route";

const read = (locale = "zh-CN") => GET(
  new Request(`http://localhost/?userId=forged&runId=forged&locale=${locale}`),
  { params: Promise.resolve({ projectId: "project", runId: "run" }) },
);

describe("story progress endpoint", () => {
  beforeEach(() => vi.clearAllMocks());

  it("scopes saved phases, episode drafts and the completion record to the owner's project and run", async () => {
    findFirst.mockResolvedValue(null);
    const response = await read();
    expect(findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { userId: "owner", project: { userId: "owner" }, projectId: "project", id: "run",
        workflowType: { in: ["story-package-generation", "original-episode-generation"] } },
      select: expect.objectContaining({
        artifacts: {
          where: {
            OR: [
              {
                step: { runId: "run", stepType: "generate_story_package" },
                OR: [
                  { artifactType: { in: ["story-package.phase", "story-package.episode.draft"] } },
                  { artifactType: "story-package.completed", refId: "run" },
                ],
              },
              {
                step: { runId: "run", stepType: "generate_original_episode" },
                artifactType: { in: ["original.episode", "original.episode.draft"] },
              },
            ],
          },
          select: { artifactType: true, refId: true, payload: true },
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        },
      }),
    }));
    expect(response.status).toBe(404);
    expect(await response.json()).toBeNull();
    expect(response.headers.get("cache-control")).toContain("no-store");
  });

  it("returns readable draft dialogue without exposing a repair prompt or provider metadata", async () => {
    findFirst.mockResolvedValue({
      status: "failed", events: [], stepAttempts: [],
      artifacts: [{
        artifactType: "story-package.episode.draft", refId: "private-key",
        payload: { data: { firstEpisode: { title: "后院", scenes: [
          { sceneNumber: 1, location: "墙角", action: "阿青回头。", dialogue: [{ speaker: "", line: "快走！" }] },
        ] } }, trace: { prompt: "private-prompt" } },
      }],
    });
    const response = await read();
    const body = await response.json();
    expect(body.sections[0]).toMatchObject({ id: "episode", items: [{ text: expect.stringContaining("快走！") }] });
    expect(JSON.stringify(body)).not.toContain("private-");
  });

  it("distinguishes an empty owned task from missing and inaccessible runs", async () => {
    findFirst.mockResolvedValue({ artifacts: [], events: [] });
    const response = await read();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ sections: [] });
  });

  it.each([["zh-CN", "第 7 集"], ["en", "Episode 7"]])("returns only readable text in %s", async (locale, title) => {
    findFirst.mockResolvedValue({
      artifacts: [{
        artifactType: "story-package.phase",
        refId: "secret",
        payload: {
          data: { episodeOutlines: [{ episodeNumber: 7, title: "Turning point", summary: "He must choose.", error: "secret" }] },
          trace: { prompt: "secret" }, input: "secret",
        },
      }],
      events: [{ payload: { provider: "secret" } }],
    });
    const response = await read(locale);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.json()).toEqual({
      sections: [{ id: "outlines", items: [{ id: "outline-7", title: title + " · Turning point", text: "He must choose." }] }],
    });
  });
});
