import { describe, expect, it } from "vitest";

import type {
  StudioExecutionSpan,
  StudioUsageCost,
  WorkflowStepSummary,
  WorkspaceSnapshot,
} from "../types";
import {
  buildOperationItems,
  filterOperationItems,
  prioritizeFocusedOperation,
  buildTraceRows,
  isOperationDeletable,
  isOperationRetryable,
  mediaTaskDestination,
  operationErrorMessage,
  operationCauseKey,
  operationCountsAsFailure,
  operationModelKey,
  operationPhaseKey,
  formatElapsedDuration,
  localizedTraceAttributes,
  traceEventLabel,
  traceEventDisplayStatus,
  traceEventSourceLabel,
  traceAgentLabel,
  traceArtifactLabel,
  traceConfigurationSources,
  traceSpanKindLabel,
  traceSpanLabel,
  type OperationItem,
  summarizeUsageCosts,
  workflowAttemptLabel,
} from "./inspector-view-model";

describe("studio inspector view model", () => {
  it.each(["image", "video"] as const)("opens the owning shot and its %s preview", kind => {
    const studioTarget = { stage: "shots", episodeId: "owner", panelId: "panel" } as const;
    expect(mediaTaskDestination({ kind, studioTarget })).toEqual({
      ...studioTarget, focus: { media: kind, preview: true },
    });
  });

  it("keeps the current episode when opening a project asset and also works before the first episode", () => {
    const task = { kind: "image", studioTarget: { stage: "assets", assetId: "parent" } } as const;
    expect(mediaTaskDestination(task)).toEqual({
      stage: "assets", episodeId: undefined, panelId: undefined, focus: { assetId: "parent" },
    });
  });

  it("omits links for deleted targets and unsupported media", () => {
    expect(mediaTaskDestination({ kind: "image" })).toBeUndefined();
    expect(mediaTaskDestination({
      kind: "audio", studioTarget: { stage: "shots", episodeId: "ep", panelId: "shot" },
    })).toBeUndefined();
  });

  it("puts a directly linked workflow or media run at the start of the operations list", () => {
    const items = [
      { id: "step-a", kind: "workflow-step", updatedAt: "1", workflow: { id: "run-a" }, step: { id: "step-a" } },
      { id: "task-b", kind: "task", updatedAt: "2", task: { id: "task-b" } },
    ] as unknown as OperationItem[];
    expect(prioritizeFocusedOperation(items, "task-b").map((item) => item.id)).toEqual(["task-b", "step-a"]);
    expect(prioritizeFocusedOperation(items, "run-a").map((item) => item.id)).toEqual(["step-a", "task-b"]);
    expect(prioritizeFocusedOperation(items)).toBe(items);
  });
  it("filters failed operation items by cause, model, and persisted phase", () => {
    const rateLimited = { id: "media-1", kind: "task", updatedAt: "1", task: {
      id: "media-1", model: "image-a", status: "failed", executionPhase: "failed",
      error: { code: "PROVIDER_HTTP_429", message: "rate limit" },
    } } as unknown as OperationItem;
    const saveFailure = { id: "media-2", kind: "task", updatedAt: "2", task: {
      id: "media-2", model: "image-b", status: "failed", executionPhase: "failed",
      error: { failureStage: "result_storage", message: "download failed" },
    } } as unknown as OperationItem;
    const dependency = { id: "step-1", kind: "workflow-step", updatedAt: "3", workflow: {
      id: "run-1", steps: [],
    }, step: { id: "step-1", status: "blocked", error: { code: "WORKFLOW_DEPENDENCY_BLOCKED" } } } as unknown as OperationItem;

    expect([rateLimited, saveFailure, dependency].map(operationCauseKey)).toEqual([
      "rate_limit", "result_storage", "dependency",
    ]);
    expect(operationModelKey(rateLimited)).toBe("image-a");
    expect(operationPhaseKey(dependency)).toBe("blocked");
    expect(filterOperationItems([rateLimited, saveFailure, dependency], {
      cause: "result_storage", model: "image-b", phase: "failed",
    })).toEqual([saveFailure]);
  });

  it("formats persisted elapsed time without inventing progress for active spans", () => {
    expect(formatElapsedDuration("2026-10-14T10:00:00.000Z", "2026-10-14T10:00:12.500Z", "zh-CN")).toBe("12 秒");
    expect(formatElapsedDuration("2026-10-14T10:00:00.000Z", "2026-10-14T10:02:03.000Z", "en")).toBe("2 min 3 s");
    expect(formatElapsedDuration("invalid", "also-invalid", "en")).toBe("—");
    expect(formatElapsedDuration("2026-10-14T10:00:00.000Z", undefined, "en")).toBe("In progress");
  });
  it("sorts project operations and filters the selected episode", () => {
    const snapshot = {
      project: { episodes: [] },
      workflows: [
        {
          id: "run-project",
          updatedAt: "2026-01-05T00:00:00.000Z",
          steps: [
            {
              id: "step-visual-design",
              completedAt: "2026-01-05T00:01:00.000Z",
              key: "design_asset_visual",
              type: "design_asset_visual",
            },
          ],
        },
        {
          id: "run-1",
          episodeId: "episode-1",
          updatedAt: "2026-01-01T00:00:00.000Z",
          steps: [
            {
              id: "step-parse",
              completedAt: "2026-01-01T00:01:00.000Z",
              key: "parse",
              type: "parse_novel",
            },
            {
              id: "step-split",
              completedAt: "2026-01-01T00:02:00.000Z",
              key: "split",
              type: "split_clips",
            },
            {
              id: "step-screenplay",
              completedAt: "2026-01-01T00:03:00.000Z",
              key: "screenplay",
              type: "generate_screenplay_beats",
            },
          ],
        },
      ],
      tasks: [
        { id: "task-1", episodeId: "episode-1", updatedAt: "2026-01-02T00:00:00.000Z" },
        { id: "task-2", episodeId: "episode-2", updatedAt: "2026-01-03T00:00:00.000Z" },
        { id: "task-project", updatedAt: "2026-01-04T00:00:00.000Z" },
      ],
    } as unknown as WorkspaceSnapshot;

    expect(buildOperationItems(snapshot, "episode-1").map((item) => item.id)).toEqual([
      "step-visual-design",
      "task-project",
      "task-1",
      "step-screenplay",
      "step-split",
      "step-parse",
    ]);
  });

  it("merges granular workflow steps with media tasks", () => {
    const snapshot = {
      project: { episodes: [] },
      workflows: [
        {
          id: "run-1",
          episodeId: "episode-1",
          updatedAt: "2026-01-01T00:00:00.000Z",
          steps: [
            {
              id: "step-1",
              key: "parse",
              type: "parse_novel",
              startedAt: "2026-01-03T00:00:00.000Z",
            },
          ],
        },
      ],
      tasks: [
        {
          id: "task-1",
          episodeId: "episode-1",
          updatedAt: "2026-01-02T00:00:00.000Z",
        },
      ],
    } as unknown as WorkspaceSnapshot;

    expect(buildOperationItems(snapshot, "episode-1")).toMatchObject([
      { id: "step-1", kind: "workflow-step" },
      { id: "task-1", kind: "task" },
    ]);
  });

  it("totals persisted usage costs", () => {
    const costs = [
      { cost: "0.125", quantity: 2 },
      { cost: "0.375", quantity: 3 },
    ] as StudioUsageCost[];
    expect(summarizeUsageCosts(costs)).toEqual({ quantity: 5, total: 0.5 });
  });

  it("allows explicit retries for every failed media task and workflow step", () => {
    const task = {
      id: "task-1",
      kind: "task",
      updatedAt: "2026-01-01T00:00:00.000Z",
      task: {
        status: "failed",
        retryCount: 0,
        maxRetries: 2,
        error: { message: "provider rejected request", retryable: false },
      },
    } as OperationItem;
    expect(isOperationRetryable(task)).toBe(true);
    expect(
      isOperationRetryable({
        id: "task-1",
        kind: "task",
        updatedAt: "2026-01-01T00:00:00.000Z",
        task: {
          status: "failed",
          retryCount: 2,
          maxRetries: 2,
          error: { message: "timeout", retryable: true },
        },
      } as OperationItem),
    ).toBe(true);

    const step = {
      id: "step-1",
      kind: "workflow-step",
      updatedAt: "2026-01-01T00:00:00.000Z",
      workflow: { status: "failed" },
      step: {
        status: "failed",
        retryable: true,
        attempt: 1,
        maxAttempts: 3,
      },
    } as OperationItem;
    expect(isOperationRetryable(step)).toBe(true);
    expect(
      isOperationRetryable({
        ...step,
        workflow: { status: "failed" },
        step: {
          status: "failed",
          retryable: false,
          attempt: 3,
          maxAttempts: 1,
        },
      } as OperationItem),
    ).toBe(true);
  });

  it("exposes one delete action for every terminal workflow", () => {
    const workflow = {
      id: "run-1",
      status: "failed",
      steps: [
        { id: "step-1", status: "succeeded" },
        { id: "step-2", status: "failed" },
        { id: "step-3", status: "pending" },
      ],
    };
    expect(
      isOperationDeletable({
        id: "step-1",
        kind: "workflow-step",
        updatedAt: "",
        workflow,
        step: workflow.steps[0],
      } as OperationItem),
    ).toBe(false);
    expect(
      isOperationDeletable({
        id: "step-2",
        kind: "workflow-step",
        updatedAt: "",
        workflow,
        step: workflow.steps[1],
      } as OperationItem),
    ).toBe(true);
  });

  it("labels run attempts without presenting a manual retry limit", () => {
    const step = {
      status: "failed",
      attempt: 3,
      maxAttempts: 3,
    } as WorkflowStepSummary;
    expect(workflowAttemptLabel(step, "zh-CN")).toBe("第 3 次运行");
    expect(workflowAttemptLabel({ ...step, attempt: 0 }, "en")).toBe("Not run");
    expect(
      operationErrorMessage(
        {
          message:
            "SCREENPLAY_CONVERT_PARTIAL_FAILED:STRUCTURED_PROVIDER_TRANSPORT_FAILED:stage=response_body;attempts=3;timeoutMs=600000;elapsedMs=41872;reason=terminated;causeCode=UND_ERR_SOCKET",
        },
        "zh-CN",
      ),
    ).toContain("不是应用超时");
  });

  it("distinguishes refused connections from interrupted or empty responses", () => {
    const message = "STRUCTURED_PROVIDER_TRANSPORT_FAILED:stage=request;attempts=1;timeoutMs=600000;elapsedMs=2132;reason=fetch failed;causeCode=ECONNREFUSED;partialBytes=0";
    const error = { message: `全剧设定与分卷规划：${message}` };
    expect(operationErrorMessage(error, "zh-CN")).toBe(
      "模型服务拒绝了连接。请检查渠道地址、端口和服务运行状态后重试。",
    );
    expect(operationErrorMessage(error, "en")).toContain("connection was refused");
    const item = {
      kind: "workflow-step", step: { error },
    } as unknown as OperationItem;
    expect(operationCauseKey(item)).toBe("network");
    expect(operationErrorMessage({ message: message.replace("ECONNREFUSED", "ENOTFOUND") }, "zh-CN"))
      .toContain("无法连接模型服务");
    expect(operationErrorMessage({ message: message.replace("request", "response_payload") }, "zh-CN"))
      .toContain("模型返回了空内容");
  });

  it("turns provider failures into actionable localized recovery steps", () => {
    expect(operationErrorMessage({ message: "STRUCTURED_PROVIDER_FAILED:429:rate limit" }, "zh-CN"))
      .toContain("等待限流窗口");
    expect(operationErrorMessage({ message: "STRUCTURED_PROVIDER_FAILED:401:unauthorized" }, "en"))
      .toContain("check the API key");
    expect(operationErrorMessage({ message: "insufficient_quota" }, "zh-CN"))
      .toContain("补足额度");
    expect(operationErrorMessage({ failureStage: "result_storage", message: "MEDIA_DOWNLOAD_FAILED:503" }, "zh-CN"))
      .toContain("重试会复用已保存的模型结果");
    expect(operationErrorMessage({ failureStage: "generation", message: "provider rejected input" }, "en"))
      .toContain("Model generation failed");
  });

  it("uses the scene design phase, not the local index, and keeps script text out of errors", () => {
    const error = {
      message:
        "STRUCTURED_SEMANTIC_INVALID:phase: 场次视听设计 5;firstEpisode.scenes.0.productionDesign.startState.body: [scene_start_state_changed] Preserve the frozen continuity.startState.body;productionDesign.startState.body: [frozen_start_state_changed] Preserve the approved starting fact exactly: 剧本原文",
    };
    expect(operationErrorMessage(error, "zh-CN")).toBe(
      "第 5 场的首帧设计与剧本中的开场状态不一致。",
    );
    expect(operationErrorMessage(error, "en")).toBe(
      "The first frame for scene 5 does not match the opening described in the script.",
    );
    const step = {
      id: "step-5", key: "generate_story_package", type: "generate_story_package",
      index: 0, status: "failed", attempt: 1, maxAttempts: 1, retryable: true, error,
    };
    const item: OperationItem = {
      id: step.id,
      kind: "workflow-step",
      updatedAt: "",
      workflow: {
        id: "run-1", workflowType: "story-package-generation", status: "failed",
        projectId: "project", traceId: "trace", spanId: "span", createdAt: "", updatedAt: "",
        steps: [step],
      },
      step,
    };
    expect(filterOperationItems([item], { cause: "output_validation" })).toEqual([item]);
  });

  it("explains missing speakers with a scene number and only the recognizable cast name", () => {
    const message = "STRUCTURED_SEMANTIC_INVALID:phase: 第一集故事正文;firstEpisode.scenes.6.dialogue.0.speaker: [draft_speaker_not_present] 外门采买管事 must be present in this scene's characters.;private details";
    expect(operationErrorMessage({ message }, "zh-CN")).toBe("第 7 场的出场名单漏了说话人「外门采买管事」。");
    expect(operationErrorMessage({ message }, "en")).toBe("The cast list for scene 7 is missing the speaker “外门采买管事”.");
    expect(operationErrorMessage({ message: message.replace("外门采买管事", "internal:secret") }, "zh-CN"))
      .toBe("第 7 场的出场名单漏了说话人。");
    for (const code of ["SEMANTIC_INVALID:episode.scenes.6.dialogue.0.speaker: [unknown_dialogue_speaker]", "SCHEMA_INVALID:firstEpisode.scenes.6.dialogue.0.speaker: Invalid option: expected one of"]) {
      expect(operationErrorMessage({ message: `STRUCTURED_${code} secret` }, "zh-CN"))
        .toBe("第 7 场的说话人不在角色名册中。");
    }
    expect(operationErrorMessage({ message: "STRUCTURED_SEMANTIC_INVALID:characters: [story_constraint_mismatch] characterCount: expected 2, received 3. secret" }, "zh-CN"))
      .toBe("角色数量与设定不一致，要求 2，实际生成 3。");
  });

  it("localizes stored output failures across locales and episode formats", () => {
    const speaker = { message: "STRUCTURED_SCHEMA_INVALID:episode.scenes.1.dialogue.0.speaker: Too small: expected string to have >=1 characters" };
    expect(operationErrorMessage(speaker, "zh-CN")).toBe("第 2 场第 1 句台词缺少说话人。");
    expect(operationErrorMessage(speaker, "en")).toBe("Line 1 in scene 2 is missing a speaker.");
    expect(operationErrorMessage({ message: "STRUCTURED_SCHEMA_INVALID:firstEpisode.scenes.2.location: Too small" }, "zh-CN"))
      .toBe("第 3 场缺少地点。");
    expect(operationErrorMessage({
      code: "STRUCTURED_SEMANTIC_INVALID",
      message: "phase: Scene design 3;productionDesign.startState.hands: [frozen_start_state_changed] script text",
    }, "zh-CN")).toBe("第 3 场的首帧设计与剧本中的开场状态不一致。");
    expect(operationErrorMessage({
      message: "STRUCTURED_SEMANTIC_INVALID:episode.scenes.1.productionDesign.startState.body: [scene_start_state_changed] script text",
    }, "zh-CN")).toBe("第 2 场的首帧设计与剧本中的开场状态不一致。");
    expect(operationErrorMessage({
      message: "STRUCTURED_SCHEMA_INVALID:phase: Scene design 6;productionDesign.motionBeats: raw details",
    }, "zh-CN")).toBe("第 6 场的生成结果格式有误，无法读取。");
    expect(operationErrorMessage({
      failureStage: "generation",
      message: "SCREENPLAY_CONVERT_PARTIAL_FAILED:STRUCTURED_SEMANTIC_INVALID:field: [unknown] script text",
    }, "zh-CN")).toBe("生成内容不符合本次创作要求。");
    expect(operationErrorMessage({
      message: "STRUCTURED_SEMANTIC_INVALID:firstEpisode.scenes.0.dialogue.0: [dialogue_prompt_missing_or_reordered] script text",
    }, "zh-CN")).toBe("第 1 场的台词有遗漏或顺序与剧本不一致。");
    expect(operationErrorMessage({ code: "STRUCTURED_JSON_INVALID" }, "en")).toBe(
      "The generated result could not be read.",
    );
  });

  it("explains media budget overrun and missing price blockers", () => {
    expect(operationErrorMessage({ code: "BILLING_MEDIA_BUDGET_EXCEEDED", message: "BILLING_MEDIA_BUDGET_EXCEEDED" }, "zh-CN"))
      .toContain("提高预算");
    expect(operationErrorMessage({ code: "BILLING_MEDIA_BUDGET_PRICE_UNKNOWN", message: "BILLING_MEDIA_BUDGET_PRICE_UNKNOWN" }, "en"))
      .toContain("Configure pricing");
  });

  it("shows the exact unfinished prerequisite on dependency-blocked workflow steps", () => {
    const error = {
      code: "WORKFLOW_DEPENDENCY_BLOCKED",
      blockedSteps: [{
        stepKey: "render",
        waitingOn: [{ stepKey: "storyboard", status: "running" }],
      }],
    };
    expect(operationErrorMessage(error, "zh-CN")).toContain("镜头规划（进行中）");
    expect(operationErrorMessage(error, "en")).toContain("Build storyboard (running)");
  });

  it("counts failed operations only and labels the two distinct storyboard states", () => {
    const items = [
      { kind: "workflow-step", step: { status: "failed" } },
      { kind: "workflow-step", step: { status: "blocked" } },
      { kind: "workflow-step", step: { status: "failed" } },
      { kind: "workflow-step", step: { status: "succeeded" } },
    ] as OperationItem[];
    expect(items.filter(operationCountsAsFailure)).toHaveLength(2);
    const error = {
      code: "WORKFLOW_DEPENDENCY_BLOCKED",
      blockedSteps: [{
        stepKey: "build_scene_storyboard",
        waitingOn: [{ stepKey: "organize_production_script", status: "failed" }],
      }],
    };
    expect(operationErrorMessage(error, "zh-CN")).toBe("镜头规划与制作等待：归位场次与本集资产（失败）");
  });

  it("builds trace rows from parent span relationships", () => {
    const spans = [
      { spanId: "root" },
      { spanId: "task", parentSpanId: "step" },
      { spanId: "step", parentSpanId: "root" },
    ] as StudioExecutionSpan[];
    expect(
      buildTraceRows(spans).map(({ depth, span }) => [span.spanId, depth]),
    ).toEqual([
      ["root", 0],
      ["step", 1],
      ["task", 2],
    ]);
  });

  it("renders media task events as history unless the latest event is active", () => {
    const event = {
      source: "media_task" as const,
      id: "event-running",
      spanId: "span-media",
      type: "running",
      status: "running",
      createdAt: "2026-01-01T00:00:00.000Z",
    };

    expect(traceEventDisplayStatus(event, "failed", false)).toBe("succeeded");
    expect(traceEventDisplayStatus(event, "running", false)).toBe("succeeded");
    expect(traceEventDisplayStatus(event, "running", true)).toBe("running");
    expect(
      traceEventDisplayStatus(
        { ...event, type: "retry_scheduled", status: "failed" },
        "failed",
        true,
      ),
    ).toBe("failed");
  });

  it("localizes trace labels without hiding diagnostic values", () => {
    const artifact = {
      spanId: "artifact-1",
      kind: "workflow_artifact",
      name: "screenplay.clip #1",
      status: "failed",
      startedAt: "2026-01-01T00:00:00.000Z",
      attributes: {
        artifactType: "screenplay.clip",
        clipIndex: 0,
        success: false,
        provider: null,
        error: "STRUCTURED_SCHEMA_INVALID:scenes.0.content.17",
      },
    } satisfies StudioExecutionSpan;

    expect(traceSpanLabel(artifact, "zh-CN")).toBe("剧本片段 1");
    expect(
      traceSpanLabel(
        {
          ...artifact,
          name: "asset-visual-design",
          kind: "workflow_run",
          attributes: {},
        },
        "zh-CN",
      ),
    ).toBe("AI 视觉设计");
    expect(
      traceSpanLabel(
        {
          ...artifact,
          name: "asset.visual-profile",
          attributes: { artifactType: "asset.visual-profile" },
        },
        "zh-CN",
      ),
    ).toBe("资产视觉设定");
    expect(traceSpanKindLabel(artifact.kind, "zh-CN")).toBe("中间结果");
    expect(traceEventLabel("artifact_committed", "zh-CN")).toBe(
      "中间结果已保存",
    );
    expect(traceEventLabel("queued", "zh-CN")).toBe("等待后台执行");
    expect(traceEventLabel("blocked", "zh-CN", "步骤 B 等待前置步骤：A（进行中）")).toBe("等待前置步骤");
    expect(traceEventLabel("blocked", "zh-CN")).toBe("等待人工确认");
    expect(traceEventSourceLabel("workflow", "zh-CN")).toBe("工作流");
    expect(traceAgentLabel("production_storyboard-generation", "zh-CN")).toBe("分镜生成");
    expect(traceAgentLabel("custom_agent", "en")).toBe("Custom agent");
    expect(traceArtifactLabel("screenplay.clip", "zh-CN")).toBe("剧本片段");
    expect(traceConfigurationSources([
      { scopeKey: "project:project-1", version: 4 },
      { scopeKey: "episode:episode-1", version: 2 },
      { scopeKey: "invalid", version: 9 },
      { scopeKey: "panel:panel-1", version: "bad" },
      { scopeKey: "user", version: 3 },
    ], "zh-CN")).toEqual([
      "项目:project-1 v4", "剧集:episode-1 v2", "invalid v9", "镜头:panel-1", "个人 v3",
    ]);
    expect(localizedTraceAttributes(artifact.attributes, "zh-CN")).toMatchObject({
      "片段序号": 0,
      "是否成功": false,
      "错误详情": "STRUCTURED_SCHEMA_INVALID:scenes.0.content.17",
    });
    expect(localizedTraceAttributes(artifact.attributes, "zh-CN")).not.toHaveProperty(
      "模型渠道",
    );
    expect(localizedTraceAttributes({ reused: true, reuseReason: "cache_fingerprint_match",
      cacheVersion: "workflow-cache-v2", promptVersion: "5", promptVersionHash: "prompt-hash" }, "zh-CN"))
      .toMatchObject({
        "复用已有结果": true,
        "复用原因": "cache_fingerprint_match",
        "缓存指纹版本": "workflow-cache-v2",
        "提示词版本": "5",
        "提示词版本摘要": "prompt-hash",
      });
    expect(localizedTraceAttributes({ fallbackUsed: true, fallbackReason: "http_503", fallbackPriceCompatibility: "different" }, "zh-CN"))
      .toMatchObject({ "降级原因": "http_503", "备用模型价格兼容性": "different" });
  });
});
