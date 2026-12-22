import { z } from "zod";
import { BillingError } from "@/lib/billing/errors";
import { normalizePriceSpec } from "./specification";
import {
  CAPABILITY_BILLING_UNITS,
  validatePricePlan,
} from "@/lib/billing/pricing-contract";

export class CatalogError extends BillingError {}

export const catalogModelInput = z
  .object({
    id: z.string().min(1).optional(),
    key: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .regex(/^[a-zA-Z0-9][a-zA-Z0-9._:/-]*$/),
    name: z.string().trim().min(1).max(200),
    capabilities: z
      .array(
        z.enum(["text", "image", "video", "audio", "lipsync", "voicedesign"]),
      )
      .min(1)
      .max(6),
    enabled: z.boolean().default(true),
    expectedVersion: z.number().int().nonnegative(),
  })
  .strict();

export const catalogPriceInput = z
  .object({
    catalogModelId: z.string().min(1),
    capability: z.string().refine((value) => value in CAPABILITY_BILLING_UNITS),
    specKey: z.string().max(600).default("default").transform((value, ctx) => {
      try { return normalizePriceSpec(value); }
      catch (error) { ctx.addIssue({ code: "custom", message: error instanceof Error ? error.message : "规格无效" }); return z.NEVER; }
    }),
    expectedVersion: z.number().int().nonnegative(),
    rates: z
      .array(
        z
          .object({
            unit: z.string(),
            unitPrice: z.union([z.string(), z.number()]),
          })
          .strict(),
      )
      .min(1)
      .max(4),
  })
  .strict();

export const billingSnapshotSchema = z
  .object({
    schemaVersion: z.literal(1),
    mode: z.enum(["legacy", "catalog"]),
    channelId: z.string().optional(),
    channelGroup: z.object({ id: z.string().nullable(), name: z.string(), multiplier: z.string() }).strict().optional(),
    globalMultiplier: z.string().optional(),
    bindingId: z.string().optional(),
    bindingVersion: z.number().int().optional(),
    catalogModelId: z.string().optional(),
    catalogKey: z.string().optional(),
    catalogName: z.string().optional(),
    provider: z.string(),
    upstreamModel: z.string(),
    capability: z.string(),
    protocol: z.string().optional(),
    // Private system endpoints/templates remain encrypted in externally readable task payloads.
    executionConfig: z.string().optional(),
    schemeId: z.string().optional(),
    priceVersion: z.number().int().optional(),
    specKey: z.string().max(600),
    rates: z.array(z.object({ unit: z.string(), unitPrice: z.string() })),
  })
  .strict();
export type BillingModelSnapshot = z.infer<typeof billingSnapshotSchema>;
export const billingSnapshotSetSchema = z
  .object({
    schemaVersion: z.literal(1),
    models: z.array(billingSnapshotSchema),
  })
  .strict();
export type BillingSnapshotSet = z.infer<typeof billingSnapshotSetSchema>;

export function requireSnapshotPrice(snapshot: BillingModelSnapshot) {
  if (!snapshot.rates.length)
    throw new CatalogError(
      `模型 ${snapshot.catalogName ?? snapshot.upstreamModel} 尚未配置有效价格`,
      400,
    );
  if (snapshot.mode === "catalog") {
    try {
      validatePricePlan(snapshot.capability, snapshot.rates);
    } catch {
      throw new CatalogError("统一模型价格方案无效，请重新配置");
    }
  }
  return snapshot;
}
