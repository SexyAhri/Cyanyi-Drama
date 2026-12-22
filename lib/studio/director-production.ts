import { Prisma } from "@prisma/client";
import { withModelBilling } from "@/lib/billing/context";
import { BillingError } from "@/lib/billing/errors";
import { submitBatchItems } from "@/lib/media/batch-submission";
import {
  assertStoryboardApprovedForMedia, createProjectImageTask, createStoryboardPanelImageTask,
  createStoryboardPanelVideoTask, ProjectAssetTaskError,
} from "@/lib/media/project-asset-tasks";
import { preflightStoryboardBatch } from "@/lib/media/storyboard-batch-preflight";
import { ConfigurationError } from "@/lib/production-configuration/store";
import { startEpisodeProductionWorkflow } from "./agent-production-actions";
import type { ProductionPreview, ProductionResult } from "./director-production-contract";
import { DirectorPlanError, loadDirectorProduction, productionDigest, type ProductionScope } from "./director-production-plan";

export function productionError(error: unknown, locale: string) {
  if (error instanceof DirectorPlanError || error instanceof ProjectAssetTaskError ||
      error instanceof BillingError || error instanceof ConfigurationError) return error;
  return new DirectorPlanError(locale === "en" ? "Could not prepare this step. Reload the plan or check Tasks."
    : "本步未完成，请刷新计划并核对任务记录。", 500);
}

type Action = { choiceId: string; revision: string; approval?: string };

export async function prepareDirectorStep(scope: ProductionScope, action: Action) {
  const { plan, defaults, batch, shots, boardStatus, snapshots } = await loadDirectorProduction(scope);
  const { userId, projectId, episodeId, locale } = scope;
  const en = locale === "en";
  const { next } = plan;
  const choice = plan.choices.find(row => row.id === action.choiceId);
  if (plan.revision !== action.revision || !next || plan.activity || !choice || plan.reviewOnly || !plan.targets.length)
    throw new DirectorPlanError(en ? "Production state changed. Reload the plan." : "本集制作状态已变化，请刷新计划。");
  const { model, channelId, resolution } = choice;
  const text = next === "script" || next === "board";
  const capability = text ? "text" : next === "video" ? "video" : "image";
  const prices = snapshots.filter(item => item.channelId === channelId && item.upstreamModel === model && item.capability === capability);
  const priced = <T>(task: () => Promise<T>) => withModelBilling({
    userId, projectId, episodeId, billingSnapshots: { schemaVersion: 1, models: prices },
  }, task);
  const mediaInput = { userId, projectId, episodeId, channelId, model, resolution, mediaDefaults: defaults };
  const warnings: string[] = [];
  const blockers: string[] = [];
  let { amount, requests, seconds } = choice;
  const items = shots.map(shot => ({ panelId: shot.id, previewConfigurationHash: "", previewRequestHash: "" }));
  if (next === "video" || next === "image") {
    assertStoryboardApprovedForMedia(boardStatus ?? "draft");
    const preflight = await priced(() => preflightStoryboardBatch({ ...mediaInput, kind: next, mode: "reference", items }));
    amount = preflight.quota.estimatedCredits;
    requests = preflight.requestCount;
    seconds = 0;
    for (const [index, item] of preflight.items.entries()) {
      const label = (en ? "Shot " : "镜头 ") + plan.targetLabels[index] + " · ";
      const preview = item.preview;
      for (const issue of item.issues) (issue.blocking ? blockers : warnings).push(label + issue.message);
      if (!preview?.requestHash || !preview.configurationHash) {
        if (!item.issues.some(issue => issue.blocking)) blockers.push(label + (en ? "Check the shot settings." : "请检查分镜设置。"));
        continue;
      }
      items[index].previewConfigurationHash = preview.configurationHash;
      items[index].previewRequestHash = preview.requestHash;
      if (Array.isArray(preview.parameters?.durations)) {
        seconds += preview.parameters.durations.reduce((sum: number, duration: string) => sum + Number.parseFloat(duration), 0);
      }
    }
    for (const issue of preflight.blockers) {
      if (!preflight.items.some(item => item.issues.some(row => row.message === issue.message))) blockers.push(issue.message);
    }
  } else if (next === "assets") {
    if (amount !== null && plan.budget !== null && new Prisma.Decimal(amount).gt(plan.budget))
      blockers.push(en ? "Estimate exceeds your remaining media budget." : "预计费用超过项目剩余媒体预算。");
  }
  if (amount === null) blockers.push(en ? "Missing price for this specification." : "当前规格未定价。");
  else if (!text && new Prisma.Decimal(amount).gt(plan.available))
    blockers.push(en ? "Insufficient available balance." : "可用余额不足。");
  const approvedRates = prices.map(item => [item.bindingVersion, item.specKey, item.priceVersion, item.rates]);
  const approval = productionDigest([plan.revision, choice, approvedRates, amount, requests, seconds, items, warnings, blockers]);
  const preview: ProductionPreview = { approval, amount, requests, seconds, warnings, blockers, resolution };
  return { preview, async submit(): Promise<ProductionResult> {
    if (!action.approval || approval !== action.approval || blockers.length)
      throw new DirectorPlanError(en ? "Review the updated estimate before proceeding." : "预检内容已变化或仍有阻塞项，请重新核价。");
    if (text) {
      const run = await startEpisodeProductionWorkflow({
        userId, projectId, targetId: episodeId, model, channelId, locale,
        operation: next === "script" ? "start_script_organization" : "start_storyboard_generation",
      });
      return { submitted: run.reused ? 0 : 1, failures: [], reused: run.reused };
    }
    const batchId = "director_" + approval;
    const results = await priced(() => submitBatchItems(plan.targets, async (targetId, index) => {
      const idempotencyKey = batchId + ":" + targetId;
      if (next === "assets") {
        const { targetType, prompt } = batch[index];
        await createProjectImageTask({ userId, projectId, batchId, targetType, targetId,
          channelId, model, prompt, resolution, mediaDefaults: defaults, idempotencyKey });
        return 1;
      }
      const input = { ...mediaInput, ...items[index], batchId, idempotencyKey };
      if (next === "image") {
        await createStoryboardPanelImageTask(input);
        return 1;
      }
      const result = await createStoryboardPanelVideoTask({ ...input, mode: "reference" });
      return result.tasks.length;
    }, error => productionError(error, locale).message));
    return {
      submitted: results.results.reduce((sum, item) => sum + item.value, 0),
      failures: results.failures.map(item => plan.targetLabels[plan.targets.indexOf(item.item)] + " · " + item.message),
    };
  } };
}
