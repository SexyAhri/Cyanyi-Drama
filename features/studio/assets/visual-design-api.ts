import type { AssetVisualProfile, AssetVisualProfileSpec } from "@/lib/assets/visual-profile";
import { generateStudioAssetVisualProfile, saveStudioAssetVisualProfile } from "../api";
import type { StudioAssetKind } from "./asset-view-model";

type Target = { targetType: StudioAssetKind; targetId: string };
type Revision = Target & { expectedUpdatedAt: string | null };
export type VisualCandidate = { workflowId: string; profile: AssetVisualProfile };
export type VisualVersions = {
  updatedAt: string | null;
  history: AssetVisualProfile[];
  candidates: VisualCandidate[];
};

export async function loadVisualVersions(projectId: string, target: Target, signal: AbortSignal): Promise<VisualVersions> {
  const response = await fetch(
    `/api/projects/${encodeURIComponent(projectId)}/assets/visual-design?${new URLSearchParams(target)}`,
    { credentials: "same-origin", cache: "no-store", signal },
  );
  if (!response.ok) throw new Error("VISUAL_VERSIONS_UNAVAILABLE");
  return response.json();
}

export async function generateVisualCandidate(projectId: string, input: Revision & {
  channelId: string;
  model: string;
  locale: "en" | "zh";
  instruction: string;
}): Promise<VisualCandidate> {
  let workflowId = "";
  const { profile } = await generateStudioAssetVisualProfile(projectId, input, {
    onWorkflowStarted: (id) => { workflowId = id; },
  });
  if (!workflowId) throw new Error("VISUAL_WORKFLOW_ID_MISSING");
  return { workflowId, profile };
}

export function saveVisualRevision(projectId: string, input: Revision & {
  spec: AssetVisualProfileSpec;
  candidateWorkflowId?: string;
}) {
  return saveStudioAssetVisualProfile(projectId, input);
}
