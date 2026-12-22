import { enqueueWorkflowJob } from "@/lib/queue/workflow-queue";
import { loadUserRuntimeSettings } from "@/lib/settings/runtime-store";
import { createOrReuseWorkflowRun } from "@/lib/workflow/store";

import type { VisualDesignTargetType } from "./visual-design";

export async function createAssetVisualDesignWorkflow(input: {
  userId: string;
  projectId: string;
  targetType: VisualDesignTargetType;
  targetId: string;
  channelId: string;
  model: string;
  locale: "en" | "zh";
  completeMissing?: boolean;
  candidate?: boolean;
  expectedUpdatedAt?: string | null;
  instruction?: string;
}) {
  const workflowInput = {
    channelId: input.channelId,
    model: input.model,
    targetType: input.targetType,
    targetId: input.targetId,
    locale: input.locale,
    ...(input.completeMissing ? { completeMissing: true } : {}),
    ...(input.candidate ? { candidate: true } : {}),
    ...(input.expectedUpdatedAt !== undefined ? { expectedUpdatedAt: input.expectedUpdatedAt } : {}),
    ...(input.instruction?.trim() ? { instruction: input.instruction.trim() } : {}),
  };
  const runtimeSettings = await loadUserRuntimeSettings(input.userId);
  const result = await createOrReuseWorkflowRun({
    id: `workflow_${crypto.randomUUID()}`,
    userId: input.userId,
    projectId: input.projectId,
    workflowType: "asset-visual-design",
    targetType: input.targetType,
    targetId: input.targetId,
    input: workflowInput,
    steps: [
      {
        key: "design_asset_visual",
        type: "design_asset_visual",
        artifactTypes: ["asset.visual-profile", "prompt.trace"],
        input: workflowInput,
        retryable: true,
        maxAttempts: runtimeSettings.workflowStepMaxAttempts,
      },
    ],
    maxAttempts: runtimeSettings.workflowStepMaxAttempts,
  });
  if (result && !result.reused)
    await enqueueWorkflowJob({
      runId: result.workflow.id,
      userId: input.userId,
      projectId: input.projectId,
      maxAttempts: 1,
    });
  if (!result) return null;
  // Active workflows are deduplicated by asset. A fill, redesign and a new
  // direction must never be mistaken for one another when reopening a draft.
  const active = result.workflow.input;
  const conflicting = result.reused && (
    Object.entries(workflowInput).some(([key, value]) => active?.[key] !== value) ||
    ["completeMissing", "candidate", "expectedUpdatedAt", "instruction"].some(
      key => !(key in workflowInput) && active?.[key] !== undefined,
    )
  );
  return { ...result, conflicting };
}
