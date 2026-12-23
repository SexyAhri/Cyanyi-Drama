import { attachSessionCookie, ensureAnonymousUser } from "@/lib/server/auth";
import { randomUUID } from "node:crypto";
import {
  createProjectImageTask,
  ProjectAssetTaskError,
  type ProjectAssetTarget,
} from "@/lib/media/project-asset-tasks";
import { loadUserRuntimeSettings } from "@/lib/settings/runtime-store";
import { submitBatchItems } from "@/lib/media/batch-submission";
import { AssetImageSkipped } from "@/lib/media/missing-asset-image";
import { BillingError } from "@/lib/billing/errors";
import { ConfigurationError } from "@/lib/production-configuration/store";

type Context = { params: Promise<{ projectId: string }> };

type BatchItem = {
  targetType: ProjectAssetTarget;
  targetId: string;
  prompt?: string;
};

export async function POST(request: Request, context: Context) {
  const { user, sessionId } = await ensureAnonymousUser();
  const { projectId } = await context.params;
  const body = await readObject(request);
  const channelId = stringValue(body.channelId);
  const model = stringValue(body.model);
  const basePrompt = stringValue(body.prompt);
  const missingOnly = body.missingOnly === true;
  const inputItems = Array.isArray(body.items)
    ? body.items.filter(isBatchItem)
    : [];
  const items = missingOnly
    ? [...new Map(inputItems.map(item => [item.targetType + ":" + item.targetId.trim(), item])).values()]
    : inputItems;

  if (body.missingOnly !== undefined && typeof body.missingOnly !== "boolean") {
    return attachSessionCookie(Response.json({ message: "missingOnly 必须是布尔值" }, { status: 400 }), sessionId);
  }
  if (missingOnly && items.length > 50) {
    return attachSessionCookie(Response.json({ message: "每次最多为 50 个资产补图" }, { status: 400 }), sessionId);
  }
  if (!channelId || !model || !basePrompt || items.length === 0) {
    return attachSessionCookie(
      Response.json(
        { message: "channelId、model、prompt 和 items 是必填项" },
        { status: 400 },
      ),
      sessionId,
    );
  }

  const batchId = `asset_batch_${randomUUID()}`;
  const mediaDefaults = await loadUserRuntimeSettings(user.id);
  const skipped: { item: BatchItem; reason: "existing" | "active" }[] = [];
  const submitted = await submitBatchItems(
    items.slice(0, 50),
    async (item) => {
      try {
        return await createProjectImageTask({
          userId: user.id,
          projectId,
          batchId,
          channelId,
          model,
          targetType: item.targetType,
          targetId: missingOnly ? item.targetId.trim() : item.targetId,
          prompt: item.prompt?.trim() || basePrompt,
          ratio: stringValue(body.ratio) || undefined,
          resolution: stringValue(body.resolution) || undefined,
          mediaDefaults: missingOnly ? { ...mediaDefaults, imageGenerationCount: 1 } : mediaDefaults,
          useSelectedReference: !missingOnly && body.useSelectedReference !== false,
          ...(missingOnly ? { missingOnly: true } : {}),
        });
      } catch (error) {
        if (!missingOnly || !(error instanceof AssetImageSkipped)) throw error;
        skipped.push({ item, reason: error.reason });
        return null;
      }
    },
    (error) => {
      if (error instanceof ProjectAssetTaskError || error instanceof BillingError || error instanceof ConfigurationError)
        return error.message;
      if (!missingOnly && error instanceof Error) return error.message;
      return "资产图片任务提交失败，请稍后重试";
    },
  );
  const results = submitted.results.flatMap(({ item, value }) => value ? [{ item, ...value }] : []);

  return attachSessionCookie(
    Response.json(
      {
        batchId,
        ...(results.length === 0 && submitted.failures.length
          ? { message: submitted.failures[0].message }
          : {}),
        count: results.length,
        results,
        failures: submitted.failures,
        ...(missingOnly ? { skipped } : {}),
        summary: missingOnly
          ? { ...submitted.summary, submitted: results.length, skipped: skipped.length }
          : submitted.summary,
      },
      { status: results.length ? 202 : skipped.length ? 200 : 400 },
    ),
    sessionId,
  );
}

function isBatchItem(value: unknown): value is BatchItem {
  if (!value || typeof value !== "object") return false;
  const item = value as Record<string, unknown>;
  return (
    (item.targetType === "character" || item.targetType === "location" || item.targetType === "prop") &&
    typeof item.targetId === "string" &&
    item.targetId.trim().length > 0 &&
    (item.prompt === undefined || typeof item.prompt === "string")
  );
}

function stringValue(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

async function readObject(request: Request) {
  try {
    const value: unknown = await request.json();
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}
