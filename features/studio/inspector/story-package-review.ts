import type { StoryPackage } from "@/lib/production/story-package-contract";
import type { ProductionDeliverableCatalog, ProductionDeliverableRecord, WorkflowRunSummary } from "../types";

export type StoryPackageTab = "overview" | "outline" | "characters" | "locations" | "props" | "episode";
type StoryDraft = ProductionDeliverableRecord & { payload: { storyPackage: StoryPackage } };

export function latestStoryPackage(catalog: ProductionDeliverableCatalog | null) {
  return catalog?.deliverables.filter((item): item is StoryDraft => {
    const story = item.payload.storyPackage;
    return item.payload.packageFormat === "cyanyi-story-package-v1" &&
      !item.supersededAt && !["superseded", "stale"].includes(item.status) &&
      !!story && typeof story === "object" && !Array.isArray(story);
  }).sort((a, b) => b.version - a.version || b.updatedAt.localeCompare(a.updatedAt))[0];
}

// The catalog and workflow summary arrive separately. Never substitute an older draft.
export function pendingStoryReview(workflows: WorkflowRunSummary[], draft: StoryDraft | undefined) {
  const run = workflows.find(item => item.workflowType === "story-package-generation");
  if (run?.status !== "succeeded" || !draft || draft.status !== "draft" || draft.payload.adoption) return;
  if (run.projectId === draft.projectId && run.storyPackageId === draft.id) return draft.id;
}
