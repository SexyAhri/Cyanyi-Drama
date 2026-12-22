import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { projectDestination, rememberPosition } from "@/features/studio/workspace-position";
import { recentDestination } from "./recent-project-shelf";
import { RecentProjects, type RecentProject } from "./recent-projects";

const findMany = vi.hoisted(() => vi.fn());
vi.mock("@/lib/server/prisma", () => ({ prisma: { project: { findMany } } }));
vi.mock("./recent-projects.module.css", () => ({ default: {} }));

const project: RecentProject = {
  id: "demo",
  name: "渡江人",
  date: "2026-01-01T09:00:00.000Z",
  accessed: true,
  preset: "chinese-ink",
  episodeSummaries: [
    { id: "first", episodeNumber: 1, name: "江心灯", frameId: null, shots: 0 },
    { id: "next", episodeNumber: 3, name: "旧人归渡", frameId: "image-id", shots: 7 },
  ],
};

const row = {
  id: project.id,
  name: project.name,
  updatedAt: new Date(project.date),
  lastAccessedAt: null,
  config: { artStyle: project.preset },
  episodes: [],
};

describe("homepage recent projects", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("resumes a saved shot only for its owner and episode", () => {
    const values = new Map<string, string>();
    vi.stubGlobal("window", { localStorage: {
      getItem: (key: string) => values.get(key),
      setItem: (key: string, value: string) => values.set(key, value),
    } });
    rememberPosition("user", project.id, "episode=next&stage=shots&panel=4&media=image&run=private");
    const position = projectDestination("user", project);
    expect(recentDestination(project, position)).toMatchObject({
      href: "/projects/demo",
      action: "继续制作首帧图",
      episode: { name: "旧人归渡" },
    });
    expect(recentDestination(project, position, "first").href).toBe("/projects/demo?ep=1&stage=writing");
    expect(recentDestination(project, projectDestination("other", project)).href)
      .toBe("/projects/demo?ep=1&stage=writing");
    rememberPosition("user", project.id, "episode=next&stage=storyboard&view=canvas");
    expect(recentDestination(project, projectDestination("user", project))).toMatchObject({
      href: "/projects/demo",
      action: "返回画布",
    });
    expect(recentDestination({ ...project, episodeSummaries: [] }, position).href).toBe("/projects/demo");
  });

  it("opens a manually chosen episode by its number, even across numbering gaps", () => {
    const item = { ...project, id: "12345678-abcd-4321-9876-1234567890ab" };
    expect(recentDestination(item, undefined, "next")).toMatchObject({
      href: "/projects/p-12345678abcd?ep=3&stage=writing",
      action: "打开剧本",
      episode: { id: "next" },
    });
  });

  it("selects an owned frame without exposing custom prompts or unrelated project content", async () => {
    findMany.mockResolvedValueOnce([{
      ...row,
      config: { artStyle: "custom:private prompt" },
      episodes: [{
        id: "one", episodeNumber: 1, name: "夜渡",
        storyboard: { _count: { panels: 4 }, panels: [{ imageAssetId: "selected" }] },
      }],
    }]);
    const section = await RecentProjects({ userId: "owner" });
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { userId: "owner" },
      take: 5,
    }));
    const query = findMany.mock.calls[0][0].select;
    expect(query.episodes.select).not.toHaveProperty("novelText");
    expect(query.episodes.select.storyboard.select.panels.where.imageAsset.task.userId).toBe("owner");
    expect(JSON.stringify(section?.props)).not.toContain("private prompt");
    const html = renderToStaticMarkup(section);
    expect(html).toContain("/api/media/assets/selected/content");
    expect(html).not.toContain("画风示例");
    expect(html).toContain("夜渡");
  });

  it("distinguishes style examples and offers the project start for an empty project", async () => {
    findMany.mockResolvedValueOnce([row]);
    const html = renderToStaticMarkup(await RecentProjects({ userId: "owner" }));
    expect(html).toContain("/theater/chinese-ink.webp");
    expect(html).toContain("画风示例");
    expect(html).toContain("创作第一集");
    expect(html).toContain('href="/projects/demo"');
  });

  it("offers creation when empty and a project list on load failure", async () => {
    findMany.mockResolvedValueOnce([]).mockRejectedValueOnce(new Error("private details"));
    const empty = renderToStaticMarkup(await RecentProjects({ userId: "owner" }));
    expect(empty).toContain("还没有项目");
    expect(empty).toContain('href="/projects?create=1"');
    const notice = renderToStaticMarkup(await RecentProjects({ userId: "owner" }));
    expect(notice).toContain('href="/projects"');
    expect(notice).not.toContain("private details");
  });
});
