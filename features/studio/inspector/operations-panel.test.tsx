import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { WorkflowRunSummary, WorkspaceSnapshot } from "../types";
import { OperationsPanel } from "./operations-panel";
import { StoryResults, storySectionText } from "../writing/story-progress";

function renderRow(patch: Partial<WorkflowRunSummary> = {}) {
  const timestamp = "2026-12-21T11:51:00Z";
  const workflow: WorkflowRunSummary = {
    id: "run",
    projectId: "project",
    traceId: "trace",
    spanId: "span",
    workflowType: "story-package-generation",
    status: "failed",
    createdAt: timestamp,
    updatedAt: timestamp,
    hasFirstEpisodeDraft: true,
    steps: [{
      id: "step",
      key: "generate_story_package",
      type: "generate_story_package",
      index: 0,
      attempt: 1,
      maxAttempts: 1,
      retryable: false,
      status: "failed",
      error: {
        message: "STRUCTURED_SEMANTIC_INVALID:phase: 场次视听设计 1;firstEpisode.scenes.0.productionDesign.startState.body: [scene_start_state_changed] private detail",
      },
    }],
    ...patch,
  };
  const snapshot = { workflows: [workflow], tasks: [] } as unknown as WorkspaceSnapshot;
  return renderToStaticMarkup(
    <TooltipProvider>
      <OperationsPanel locale="zh-CN" snapshot={snapshot} onRefresh={() => undefined} onTrace={() => undefined} />
    </TooltipProvider>,
  );
}

describe("failed operation recovery", () => {
  it("surfaces the readable failure, the saved draft and a visible retry without rendering diagnostics", () => {
    const html = renderRow();
    expect(html).toContain("第 1 场的首帧设计与剧本中的开场状态不一致。");
    expect(html).toContain("查看第一集草稿</button>");
    expect(html).toContain("按原配置重试</button>");
    expect(html).not.toMatch(/STRUCTURED_SEMANTIC_INVALID|productionDesign|private detail/);
  });

  it("hides the draft action when a draft cannot be recovered", () => {
    expect(renderRow({ hasFirstEpisodeDraft: undefined })).not.toContain("查看第一集草稿");
    expect(renderRow({ workflowType: "other" })).not.toContain("查看第一集草稿");
    expect(renderRow({ status: "running" })).not.toContain("查看第一集草稿");
  });

  it.each(["running", "failed", "succeeded"])("shows read-only continuation results only when available (%s)", status => {
    const run = {
      workflowType: "original-episode-generation", episodeId: "second", status,
      steps: [{
        id: "write", key: "generate_original_episode", type: "generate_original_episode",
        index: 0, attempt: 1, maxAttempts: 1, retryable: false, status,
      }],
    };
    expect(renderRow({ ...run, storyPhaseCount: 0 })).not.toContain("查看已生成");
    expect(renderRow({ ...run, storyPhaseCount: 1 })).toContain("查看已生成");
    expect(renderRow({ ...run, workflowType: "other", storyPhaseCount: 1 })).not.toContain("查看已生成");
  });

  it("keeps the correct episode number and draft status in the preview and copied text", () => {
    const section = {
      id: "episode" as const, label: "第 2 集 · 草稿待校对",
      items: [{ id: "one", title: "第 1 场", text: "沈砚拿起药碾。" }],
    };
    const html = renderToStaticMarkup(<StoryResults locale="zh-CN"
      progress={{ sections: [section], failed: false, reload: () => undefined }} />);
    expect(html).toContain(section.label);
    expect(html).not.toMatch(/第一集正文|<textarea|采用此稿/);
    expect(storySectionText(section)).toBe("第 2 集 · 草稿待校对\n\n第 1 场\n沈砚拿起药碾。");
  });

  it.each(["running", "failed", "paused", "succeeded"])("opens saved phases while the run is %s, even without an episode", status => {
    const html = renderRow({ status, storyPhaseCount: 21, hasFirstEpisodeDraft: undefined });
    expect(html).toContain("查看已生成");
    expect(html).not.toContain("查看第一集草稿");
    expect(renderRow({ status, storyPhaseCount: 0, hasFirstEpisodeDraft: undefined })).not.toContain("查看已生成");
  });
});
