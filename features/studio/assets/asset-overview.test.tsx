import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { MediaTask } from "@/lib/media/task-contract";
import { AssetFilters, AssetOverview, useAssetOverview } from "./asset-overview";
import { useAssetFill } from "./asset-fill-actions";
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
  { id: "pen", name: "水笔", kind: "prop", description: null, generationPrompt: "水笔", candidates: [] },
];

const tasks = [
  { kind: "image", status: "running", targetId: "room", updatedAt: "2026-02-01" },
  { kind: "image", status: "failed", targetId: "room", updatedAt: "2026-01-01" },
  { kind: "image", status: "failed", targetId: "pen", updatedAt: "2026-02-01" },
] as MediaTask[];

function Library({ filter, noModels = false }: { filter: AssetFilter; noModels?: boolean }) {
  const overview = useAssetOverview({ entities: assets, filter, projectId: "p", tasks });
  const fill = useAssetFill({
    projectId: "p", locale: "zh-CN", tasks, onRefresh: vi.fn(),
    entities: overview.groups[filter].map(item => item.entity),
    config: { characterModel: null, locationModel: null },
    models: noModels ? [] : [{
      id: "m", channelId: "c", channelName: "测试", modelId: "image", name: "生图", type: "image", modalities: ["image"],
    }],
  });
  return (
    <>
      <AssetFilters groups={overview.groups} locale="zh-CN" filter={filter} onFilter={vi.fn()}
        hasEpisode={false} episodeLoaded={overview.episodeLoaded} />
      <AssetOverview fill={fill} overview={overview} filter={filter} locale="zh-CN" onSelect={vi.fn()} />
    </>
  );
}

describe("asset overview", () => {
  it("offers only the missing idle asset for direct retry or batch submission", () => {
    const html = renderToStaticMarkup(<Library filter="all" />);
    expect(html).toContain("一键补图 · 1");
    expect(html).toContain('aria-label="重试 · 水笔"');
    expect(html).not.toMatch(/(重试|补图) · (林舟|展厅)/);
    const unavailable = renderToStaticMarkup(<Library filter="missing" noModels />);
    expect(unavailable).toContain("暂无可用图片模型");
    expect(unavailable).not.toContain("一键补图");
    expect(unavailable).toMatch(/<button(?=[^>]*aria-label="重试 · 水笔")(?=[^>]*disabled)/);
  });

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
