import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { makePackage } from "@/lib/production/story-package-test-fixture";
import type { EpisodeSourceVersionRecord } from "@/lib/projects/types";
import { EpisodeSidebar } from "../components/episode-sidebar";
import type {
  ProductionClipRecord,
  ProductionDeliverableCatalog,
  WorkspaceSnapshot,
} from "../types";
import { getWritingView, ScreenplayList } from "./writing-workspace";

const savedText = "稿".repeat(2504);
const source = { kind: "adapted", id: "active", content: savedText } as EpisodeSourceVersionRecord;
const view = {
  catalog: { activeSourceKind: "adapted", activeSourceId: source.id, sources: [source], manuscript: null },
  activeKind: "adapted",
  selectedIds: {},
  savedText,
  novelText: "未保存的修改",
  adaptationDraft: null,
} satisfies Omit<Parameters<typeof getWritingView>[0], "tab">;

describe("writing workspace", () => {
  it("counts the production script in Scenes even without an original or with an unsaved draft", () => {
    expect(getWritingView({ ...view, tab: "screenplay" }).displayedTextLength).toBe(2504);
    expect(getWritingView({ ...view, tab: "original" }).displayedTextLength).toBe(0);
    expect(getWritingView({ ...view, tab: "adapted" }).displayedTextLength).toBe(view.novelText.length);
    expect(getWritingView({ ...view, tab: "adapted", catalog: null }).displayedTextLength).toBe(view.novelText.length);
  });

  it("keeps the header in sync with older versions and streaming adaptations", () => {
    const older = { ...source, id: "older", content: "旧版本" };
    const selection = {
      ...view,
      catalog: { ...view.catalog, sources: [source, older] },
      selectedIds: { adapted: older.id },
    };
    const result = getWritingView({ ...selection, tab: "adapted" });
    expect(result.selectedSourceIsActive).toBe(false);
    expect(result.displayedTextLength).toBe(older.content.length);
    expect(result.panes.find((item) => item.kind === "adapted")?.displayedText).toBe(older.content);
    const adaptationDraft = {
      episodeId: "first", status: "running", phase: "generating", content: "正在改编",
    } as const;
    expect(getWritingView({ ...selection, tab: "adapted", adaptationDraft }).displayedTextLength).toBe(4);
    expect(getWritingView({ ...selection, tab: "screenplay", adaptationDraft }).displayedTextLength).toBe(2504);
  });

  it("shows each scene's shot count without inventing a count for unplanned scenes", () => {
    const clips = [1, 5, null].map((shotCount, clipIndex): ProductionClipRecord => ({
      id: String(clipIndex), clipIndex, shotCount, episodeId: "first", projectId: "project",
      summary: `场次 ${clipIndex + 1}`, content: "", screenplay: null, startText: null, endText: null,
      characters: [], locations: [], props: [], status: "screenplay_ready",
      createdAt: "2026-12-21T00:00:00Z", updatedAt: "2026-12-21T00:00:00Z",
    }));
    const render = (locale: "zh-CN" | "en") => renderToStaticMarkup(
      <ScreenplayList clips={clips} locale={locale} emptyLabel="empty" isLoading={false} onSelect={vi.fn()} />,
    );
    const html = render("zh-CN");
    expect(html.match(/<article/g)).toHaveLength(3);
    expect(html.match(/\d+ 个镜头/g)).toEqual(["1 个镜头", "5 个镜头"]);
    expect(render("en").match(/\d+ shots?/g)).toEqual(["1 shot", "5 shots"]);
    clips[0].storyboardPanels = [];
    clips[1].storyboardPanels = Array.from({ length: 5 }, (_, index) => ({
      id: "panel-" + index, panelIndex: index + 8,
    }));
    expect(render("zh-CN")).toContain("镜头 09–13");
    expect(render("zh-CN")).toContain("待拆镜");
    expect(render("en")).toContain("Shots 09–13");
    expect(render("en")).not.toContain("1 shot");
  });

  it("lists the adopted episode only once and keeps the package draft in Story materials", () => {
    const storyPackage = makePackage();
    const episode = { id: "first", name: storyPackage.firstEpisode.title, episodeNumber: 1, novelText: savedText };
    const snapshot = {
      project: { id: "project", episodes: [episode] }, workflows: [], tasks: [],
    } as unknown as WorkspaceSnapshot;
    const deliverables = {
      deliverables: [{
        id: "package", version: 1, title: "策划包", status: "approved",
        payload: { packageFormat: "cyanyi-story-package-v1", storyPackage },
      }],
    } as unknown as ProductionDeliverableCatalog;
    const html = renderToStaticMarkup(
      <EpisodeSidebar createEpisode={vi.fn()} locale="zh-CN" onCreated={vi.fn()} onRefresh={vi.fn()} onReviewStory={vi.fn()}
        onSelect={vi.fn()} selectedEpisodeId={episode.id} snapshot={snapshot} models={[]} deliverables={deliverables} />,
    );
    expect(html).toContain(">首集策划稿<");
    expect(html.indexOf("首集策划稿")).toBeLessThan(html.indexOf("分集剧本"));
    expect(html.match(/>01</g)).toHaveLength(1);
    expect(html.split(episode.name)).toHaveLength(2);
    expect(html).toContain(`${savedText.length.toLocaleString()} 字符`);
  });
});
