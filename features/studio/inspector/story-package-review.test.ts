import { describe, expect, it } from "vitest";
import { completedStoryPackageId } from "@/lib/workflow/story-progress";
import type { ProductionDeliverableCatalog, WorkflowRunSummary } from "../types";
import { latestStoryPackage, pendingStoryReview } from "./story-package-review";

const completed = { deliverable: { id: "new-package" }, episodeCount: 2 };
const result = {
  id: "story-run", projectId: "project", workflowType: "story-package-generation",
  status: "succeeded", storyPackageId: completedStoryPackageId(completed),
} as WorkflowRunSummary;
const draft = {
  id: "new-package", projectId: "project", status: "draft", version: 2,
  payload: { packageFormat: "cyanyi-story-package-v1", storyPackage: { title: "雨夜" } },
};
const select = (...rows: unknown[]) => latestStoryPackage({ deliverables: rows } as ProductionDeliverableCatalog);

describe("story package review", () => {
  it("waits for the saved version whether the workflow or catalog arrives first", () => {
    const previous = { ...draft, version: 1, id: "previous" };
    const dossier = { ...draft, version: 3, payload: { packageFormat: "cyanyi-manuscript-dossier-v1" } };
    expect(pendingStoryReview([result], undefined)).toBeUndefined();
    expect(pendingStoryReview([result], select(previous))).toBeUndefined();
    expect(pendingStoryReview([], select(draft))).toBeUndefined();
    expect(pendingStoryReview([result], select(previous, dossier, draft))).toBe("new-package");
    expect(pendingStoryReview([result], select(draft, { ...draft, id: "later", version: 3 }))).toBeUndefined();
  });

  it("does not open on progress, failure or an unrelated result, then opens on successful retry", () => {
    for (const status of ["queued", "running", "failed", "paused", "canceled"]) {
      expect(pendingStoryReview([{ ...result, status }, result], select(draft))).toBeUndefined();
    }
    expect(pendingStoryReview([{ ...result, projectId: "other" }], select(draft))).toBeUndefined();
    expect(pendingStoryReview([{ ...result, workflowType: "original-episode-generation" }], select(draft))).toBeUndefined();
    expect(pendingStoryReview([result], select(draft))).toBe("new-package");
    expect(completedStoryPackageId({ deliverable: { id: " " } })).toBeUndefined();
  });

  it("keeps adopted material available manually and ignores stale or incomplete data", () => {
    for (const status of ["approved", "locked", "review", "superseded", "stale"]) {
      expect(pendingStoryReview([result], select({ ...draft, status }))).toBeUndefined();
    }
    expect(select({ ...draft, status: "approved" })?.id).toBe(draft.id);
    expect(select({ ...draft, supersededAt: "2026-12-22" })).toBeUndefined();
    expect(select({ ...draft, payload: { ...draft.payload, storyPackage: null } })).toBeUndefined();
    expect(pendingStoryReview([result], select({ ...draft, payload: { ...draft.payload, adoption: {} } }))).toBeUndefined();
  });
});
