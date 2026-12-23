import { renderToStaticMarkup } from "react-dom/server";
import type { ComponentProps } from "react";
import { describe, expect, it, vi } from "vitest";
import type { StoryboardBatchPreflightResult } from "@/lib/media/storyboard-batch-preflight";
import type { StudioStoryboardPanel } from "../types";
import { PromptPreview } from "./generation-dialogs";
import { ShotContext } from "./shot-context";
import { ShotGenerationAction } from "./shot-generation-action";
import { ShotMonitor } from "./shot-monitor";
import { ShotGenerator } from "./shot-generator";

const shot: StudioStoryboardPanel = {
  id: "panel-8", panelIndex: 7, description: "楼梯间", videoPrompt: "两人同时看向楼下",
  worldContext: { dialogueLedger: [{ speaker: "甲", content: "到了吗？" }, { speaker: "乙", content: "在楼下。" }] },
  storyboardId: "storyboard", clipId: null, clipPanelIndex: null, sceneNumber: 2, shotType: null,
  cameraMove: null, locationName: "楼梯间", characters: ["甲", "乙"], props: [], imagePrompt: null,
  speakingCharacter: null, lipSyncText: null, voiceoverText: null, startState: {}, endState: {},
  motionBeats: [], vfxCues: [], sfxCues: [], sourceEvidence: [], imageAssetId: null,
  videoAssetId: null, videoSegments: [], lipSyncAssetId: null, createdAt: "", updatedAt: "",
};

describe("shot generation", () => {
  it.each([
    ["video", "0–3秒　俯拍近景，雨落在窗台", "time"],
    ["image", "场景：窗台\n镜头：近景", "cast"],
  ] as const)("uses the themed prompt editor for %s with and without a model", (kind, value, tone) => {
    const panel = { ...shot, imagePrompt: kind === "image" ? value : null, videoPrompt: kind === "video" ? value : null };
    const model = { id: "m", channelId: "c", channelName: "Test", modelId: "m", name: "Test", type: kind, modalities: [kind] };
    const render = (models: typeof model[]) => renderToStaticMarkup(<ShotGenerator
      projectId="p" episodeId="e" kind={kind} locale="zh-CN" panel={panel} panels={[panel]}
      models={models} analysisModels={[]} active={false} modelId={models[0]?.id ?? ""} onModelChange={vi.fn()}
      previewOpen={false} monitor={null} context={null}
      onChooseImage={vi.fn()} onSave={vi.fn()} onCompleted={vi.fn()} />);
    for (const html of [render([]), render([model])]) {
      expect(html).toContain(value + "</textarea>");
      expect(html).toContain('data-tone="' + tone + '"');
      expect(html).not.toMatch(/<textarea[^>]* disabled=""/);
      for (const label of ["自定义生成", "局部优化", "精简", "历史版本"])
        expect(html.split(label + "</button>")).toHaveLength(2);
      expect(html).not.toMatch(/AI (设计|补词)<\/button>/);
      expect(html.includes("自动格式")).toBe(kind === "video");
      expect(html.includes("重新生成</button>")).toBe(kind === "video");
      expect(html.includes("引用素材</button>")).toBe(kind === "video");
    }
    expect(render([model])).toContain("<summary");
  });

  it("keeps an editable prompt when no channel or first frame is configured", () => {
    const html = renderToStaticMarkup(<ShotGenerator
      projectId="p" episodeId="e" kind="video" locale="zh-CN" panel={shot} panels={[shot]}
      models={[]} analysisModels={[]} active={false} modelId="" onModelChange={vi.fn()}
      previewOpen={false} monitor={null} context={null}
      onChooseImage={vi.fn()} onSave={vi.fn()} onCompleted={vi.fn()} />);
    expect(html).toContain("文生视频");
    expect(html).toContain('id="shot-prompt"');
    expect(html).toContain("两人同时看向楼下");
    expect(html).toContain("没有可用的视频模型");
    expect(html).toMatch(/<button[^>]+ disabled=""[^>]*>(?:(?!<\/button>)[\s\S])*生成视频/);
  });

  it("shows dialogue order, playable output and explicit adoption immediately", () => {
    const html = renderToStaticMarkup(<>
      <ShotContext panel={shot} locale="zh-CN" onOpenAudio={vi.fn()} />
      <ShotMonitor
        kind="video" panel={shot} locale="zh-CN" uploading={false} onUpload={vi.fn()}
        busyTaskId="" deletingAssetId="" isSelecting={false} onDelete={vi.fn()} onSelect={vi.fn()} onTaskAction={vi.fn()}
        candidates={[{ id: "video", assetId: "video", url: "/api/media/assets/video/content", createdAt: "2026-12-21",
          status: "succeeded", selected: false, kind: "video" }]} />
    </>);
    expect(html).toContain("/api/media/assets/video/content");
    expect(html).toContain("选用视频");
    expect(html).toContain("台词与音色");
    expect(html).not.toContain("复核");
    expect(html).toMatch(/甲[\s\S]*到了吗？[\s\S]*乙[\s\S]*在楼下。/);
  });
});

describe("single-shot action", () => {
  const plan: StoryboardBatchPreflightResult = {
    items: [{
      panelId: shot.id, issues: [],
      preview: {
        basePrompt: "双人中景", compiledPrompt: "双人中景", finalPrompt: "双人中景", kind: "video",
        issues: [], safetyRewrites: [], sources: [], submissionMode: "verbatim", referenceCount: 1,
        parameters: { ratio: "9:16", resolution: "768p", durations: ["10s"] },
        maxDurationSeconds: 10, configurationHash: "config", requestHash: "request",
      },
    }],
    quota: { status: "sufficient", availableCredits: "1", estimatedCredits: "0.1", providerBalance: "unavailable" },
    projectBudget: { configured: false, limit: null, unit: "credit", actual: "0", reserved: "0", remaining: null, exceeded: false },
    batchBudget: { configured: false, limit: null, estimate: "0.1", exceeds: false },
    requestCount: 1, blockers: [],
  };
  it("shows the final submission with the same tones, without exposing markup as HTML", () => {
    const preview = { ...plan.items[0].preview!, finalPrompt: "0–3秒 俯拍近景，<img src=x>" };
    const html = renderToStaticMarkup(<PromptPreview
      kind="video" locale="zh-CN" error="" loading={false} preview={preview} />);
    expect(html).toContain('data-tone="time">0–3秒</span>');
    expect(html).toContain('data-tone="direction">俯拍近景</span>，&lt;img src=x&gt;');
    expect(html).not.toMatch(/<img|<textarea|双人中景/);
  });

  function renderAction(props: Partial<ComponentProps<typeof ShotGenerationAction>>) {
    return renderToStaticMarkup(<ShotGenerationAction
      kind="video" locale="zh-CN" plan={plan} disabled={false} dirty={false} busy={false}
      checking={false} active={false} onGenerate={vi.fn()} onRecheck={vi.fn()} {...props} />);
  }

  it("offers one enabled frame picker in place of a blocked generation and irrelevant retry", () => {
    const issue = { code: "missing_reference_frame", message: "该模型要求参考图", blocking: true };
    const html = renderAction({
      plan: { ...plan, blockers: [issue], requestCount: 0 },
      blocker: issue.message, disabled: true, onChooseFrame: vi.fn(),
    });
    expect(html).toContain("选首帧");
    expect(html).toContain("9:16 · 768p · 10s");
    expect(html).not.toMatch(/生成视频|重新检查|预计冻结| disabled=""/);
  });

  it("shows a failed check with a retry and no submit action", () => {
    const html = renderAction({ plan: undefined, disabled: true, error: "网络请求失败" });
    expect(html).toContain("网络请求失败");
    expect(html).toContain("重新检查");
    expect(html).not.toMatch(/生成视频|选首帧/);
  });

  it("offers the next missing step for a first-and-last-frame model", () => {
    const issue = { code: "first_last_required", message: "需要首尾帧", blocking: true };
    const blocked = { plan: { ...plan, blockers: [issue], requestCount: 0 }, blocker: issue.message,
      disabled: true, onEditStoryboard: vi.fn() };
    expect(renderAction(blocked)).toContain("分镜设计");
    expect(renderAction({ ...blocked, onChooseFrame: vi.fn() })).toContain("选首帧");
    const last = renderAction({ ...blocked, onChooseLastFrame: vi.fn() });
    expect(last).toContain("选尾帧");
    expect(last).not.toMatch(/重新检查|生成视频|分镜设计/);
    expect(renderAction({ ...blocked, onUsePair: vi.fn() })).toContain("切换到首尾帧");
  });

  it("does not submit while a budget is blocking the request", () => {
    const issue = { code: "media_project_budget_exceeded", message: "超出项目媒体预算", blocking: true };
    const html = renderAction({ plan: { ...plan, blockers: [issue] }, blocker: issue.message, disabled: true });
    expect(html).toContain("超出项目媒体预算");
    expect(html).toContain("重新检查");
    expect(html).not.toContain("生成视频");
  });

  it("shows the quote, trial label and request count only for the checked input", () => {
    const html = renderAction({ dirty: true, plan: { ...plan, requestCount: 2 } });
    expect(html).toContain("预计冻结 ¥0.10");
    expect(html).toContain("试拍视频 × 2");
    const pending = renderAction({ plan: undefined, checking: true, disabled: true });
    expect(pending).toMatch(/<button[^>]+ disabled=""/);
    expect(pending).not.toMatch(/预计冻结|试拍视频/);
  });
});
