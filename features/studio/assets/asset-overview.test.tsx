import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { MediaTask } from "@/lib/media/task-contract";
import { AssetFilters, AssetOverview, useAssetOverview } from "./asset-overview";
import type { AssetFilter, StudioAssetEntity } from "./asset-view-model";

const assets: StudioAssetEntity[] = [
  {
    id: "hero", name: "林舟", kind: "character", description: "蓝色外套", generationPrompt: "",
    candidates: [
      { id: "new", assetId: "second", url: "/second.png", description: null, createdAt: "", selected: false },
      { id: "old", assetId: "first", url: "/first.png", description: null, createdAt: "", selected: true },
    ],
  },
  { id: "room", name: "展厅", kind: "location", description: "白墙", generationPrompt: "", candidates: [] },
  { id: "pen", name: "水笔", kind: "prop", description: null, generationPrompt: "", candidates: [] },
];

const tasks = [
  { kind: "image", status: "running", targetId: "room", updatedAt: "2026-02-01" },
  { kind: "image", status: "failed", targetId: "room", updatedAt: "2026-01-01" },
  { kind: "image", status: "failed", targetId: "pen", updatedAt: "2026-02-01" },
] as MediaTask[];

function Library({ filter }: { filter: AssetFilter }) {
  const overview = useAssetOverview({ entities: assets, filter, projectId: "p", tasks });
  return (
    <>
      <AssetFilters groups={overview.groups} locale="zh-CN" filter={filter} onFilter={vi.fn()}
        hasEpisode={false} episodeLoaded={overview.episodeLoaded} />
      <AssetOverview overview={overview} filter={filter} locale="zh-CN" onSelect={vi.fn()} />
    </>
  );
}

describe("asset overview", () => {
  it("shows the chosen image and the latest per-asset state", () => {
    const html = renderToStaticMarkup(<Library filter="all" />);
    expect(html).toContain('src="/first.png"');
    expect(html).not.toContain("/second.png");
    expect(html).toContain("林舟 · 已选用");
    expect(html).toContain("展厅 · 生成中");
    expect(html).toContain("水笔 · 上次生成失败");
    expect(html).not.toContain("本集");
  });

  it("separates missing images from failed attempts and hides empty groups", () => {
    const missing = renderToStaticMarkup(<Library filter="missing" />);
    expect(missing).not.toContain("林舟");
    expect(missing).toContain("展厅");
    expect(missing).toContain("水笔");
    const failed = renderToStaticMarkup(<Library filter="failed" />);
    expect(failed).not.toMatch(/展厅|林舟|角色|场景/);
    expect(failed).toContain("水笔");
  });
});
