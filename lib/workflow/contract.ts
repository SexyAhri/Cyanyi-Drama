export const VIDEO_PROMPT_FILL_TARGET = "storyboard_panel_prompt_video_fill";

export const WORKFLOW_RUN_STATUSES = [
  "queued",
  "running",
  "canceling",
  "paused",
  "failed",
  "blocked",
  "succeeded",
  "canceled",
] as const;
export type WorkflowRunStatus = (typeof WORKFLOW_RUN_STATUSES)[number];

export const WORKFLOW_STEP_STATUSES = [
  "pending",
  "ready",
  "running",
  "paused",
  "failed",
  "blocked",
  "succeeded",
] as const;
export type WorkflowStepStatus = (typeof WORKFLOW_STEP_STATUSES)[number];

export function isStoryboardPanelStep(type: string) {
  return type === "design_storyboard_media_prompt" || type === "review_storyboard_video";
}

export function workflowConfigurationScope(target: {
  projectId: string;
  episodeId?: string | null;
  targetType?: string | null;
  targetId?: string | null;
  input?: Record<string, unknown>;
  steps?: Pick<WorkflowStepInput, "type" | "input">[];
}) {
  const { projectId, episodeId } = target;
  const targetId = target.targetId?.trim();
  const targetType = target.targetType?.trim();
  const panel = targetType === "storyboard_panel" || targetType === "storyboard_panel_video_review"
    || targetType?.startsWith("storyboard_panel_prompt_");
  // The generic workflow endpoint can supply only the step's panel ID.
  const step = target.steps?.length === 1 ? target.steps[0] : undefined;
  const stepPanelId = step && isStoryboardPanelStep(step.type) ? step.input?.panelId ?? target.input?.panelId : undefined;
  const panelId = panel && targetId ? targetId : stepPanelId;
  return {
    projectId,
    ...(episodeId ? { episodeId } : {}),
    ...(episodeId && typeof panelId === "string" && panelId ? { panelId } : {}),
  };
}

export type WorkflowStepInput = {
  key: string;
  type: string;
  dependsOn?: string[];
  artifactTypes?: string[];
  requiredArtifactTypes?: string[];
  retryable?: boolean;
  failureMode?: "fail_run";
  input?: Record<string, unknown>;
  maxAttempts?: number;
};

export type WorkflowRunDefinition = {
  id: string;
  userId: string;
  projectId: string;
  episodeId?: string;
  workflowType: string;
  targetType?: string;
  targetId?: string;
  input?: Record<string, unknown>;
  steps: WorkflowStepInput[];
  maxAttempts?: number;
  expectedConfigurationHash?: string;
};

export function assertUniqueStepKeys(steps: WorkflowStepInput[]) {
  const keys = new Set<string>();
  for (const step of steps) {
    const key = step.key.trim();
    if (!key) throw new Error("WORKFLOW_STEP_KEY_REQUIRED");
    if (keys.has(key)) throw new Error(`WORKFLOW_STEP_KEY_DUPLICATE:${key}`);
    keys.add(key);
  }
}

export function assertWorkflowDefinition(steps: WorkflowStepInput[]) {
  assertUniqueStepKeys(steps);
  const keys = new Set(steps.map((step) => step.key.trim()));
  for (const step of steps) {
    for (const dependency of step.dependsOn ?? []) {
      if (!keys.has(dependency))
        throw new Error(
          `WORKFLOW_DEPENDENCY_NOT_FOUND:${step.key}:${dependency}`,
        );
      if (dependency === step.key)
        throw new Error(`WORKFLOW_DEPENDENCY_SELF:${step.key}`);
    }
  }
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const byKey = new Map(steps.map((step) => [step.key, step]));
  const visit = (key: string) => {
    if (visiting.has(key)) throw new Error(`WORKFLOW_DEPENDENCY_CYCLE:${key}`);
    if (visited.has(key)) return;
    visiting.add(key);
    for (const dependency of byKey.get(key)?.dependsOn ?? []) visit(dependency);
    visiting.delete(key);
    visited.add(key);
  };
  for (const key of keys) visit(key);
}

export function canPause(status: WorkflowRunStatus) {
  return status === "queued" || status === "running";
}

export function canResume(status: WorkflowRunStatus) {
  return status === "paused" || status === "failed" || status === "blocked";
}

export function canRetry(status: WorkflowRunStatus) {
  return status === "failed" || status === "blocked";
}

export function canCancel(status: WorkflowRunStatus) {
  return (
    status === "queued" ||
    status === "running" ||
    status === "canceling" ||
    status === "paused"
  );
}

export function assertWorkflowAction(
  action: "pause" | "resume" | "retry" | "cancel",
  status: WorkflowRunStatus,
) {
  const allowed =
    action === "pause"
      ? canPause(status)
      : action === "resume"
        ? canResume(status)
        : action === "retry"
          ? canRetry(status)
          : canCancel(status);
  if (!allowed)
    throw new Error(
      `WORKFLOW_${action.toUpperCase()}_INVALID_STATUS:${status}`,
    );
}

export function nextRunnableStep(
  steps: Array<{ stepIndex: number; status: WorkflowStepStatus }>,
) {
  const ordered = [...steps].sort((a, b) => a.stepIndex - b.stepIndex);
  const firstIncomplete = ordered.find((step) => step.status !== "succeeded");
  if (
    !firstIncomplete ||
    ["running", "paused"].includes(firstIncomplete.status)
  )
    return null;
  return firstIncomplete.status === "pending" ||
    firstIncomplete.status === "ready" ||
    firstIncomplete.status === "failed"
    ? firstIncomplete
    : null;
}
