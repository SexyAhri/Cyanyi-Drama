import type { Prisma } from "@prisma/client";
import { CatalogError } from "@/lib/model-catalog/contract";
import { normalizePriceSpec, priceSpecMatches, priceSpecsAmbiguous } from "@/lib/model-catalog/specification";
import { pricePresets } from "./price-presets";

type BaseRate = { unit: string; unitPrice: string; id?: string };
export type BaseScheme = {
  specKey: string; active: boolean; rates: BaseRate[];
  schemeId?: string; priceVersion?: number; preset?: boolean;
};
type ChannelRate = { id: string; specKey: string; unit: string; unitPrice: Prisma.Decimal; active: boolean };
type CatalogPrice = {
  id: string; capability: string; specKey: string; active: boolean; version: number;
  revisions: Array<{ active: boolean; rates: Prisma.JsonValue }>;
};

export function channelSchemes(prices: ChannelRate[]): BaseScheme[] {
  const groups = new Map<string, ChannelRate[]>();
  for (const row of prices) {
    const group = groups.get(row.specKey) ?? [];
    group.push(row);
    groups.set(row.specKey, group);
  }
  return Array.from(groups, ([specKey, rows]) => {
    // A change of billing unit leaves earlier units inactive in the same scheme.
    const active = rows.filter(row => row.active);
    return { specKey, active: !!active.length, rates: (active.length ? active : rows)
      .map(row => ({ unit: row.unit, unitPrice: row.unitPrice.toString(), id: row.id })) };
  });
}

export function catalogSchemes(schemes: CatalogPrice[], capability: string): BaseScheme[] {
  return schemes.filter(scheme => scheme.capability === capability).map(scheme => {
    const revision = scheme.revisions[0];
    return { specKey: scheme.specKey, active: scheme.active && !!revision?.active,
      rates: (revision?.rates ?? []) as BaseRate[], schemeId: scheme.id, priceVersion: scheme.version };
  });
}

/** Never let a built-in sub-tier bypass a manual price or a disabled parent, including a manual default. */
function applicablePresets(model: string, capability: string, saved: { specKey: string }[]) {
  if (saved.some(scheme => scheme.specKey === "default")) return [];
  return pricePresets(model, capability).filter(preset => {
    const conditions = Object.fromEntries(preset.specKey.split("&").map(part => part.split("=")));
    return !saved.some(({ specKey }) => priceSpecMatches(specKey, conditions) || priceSpecsAmbiguous(specKey, preset.specKey));
  });
}

export function withPricePresets(model: string, capability: string, saved: BaseScheme[]): BaseScheme[] {
  const presets = applicablePresets(model, capability, saved)
    .map(({ specKey, rates }) => ({ specKey, rates, active: true, preset: true }));
  return [...presets, ...saved];
}

export function writableSpecKey(capability: string, raw: unknown) {
  if (typeof raw !== "string" || raw.length > 600) throw new CatalogError("计费规格无效");
  let specKey: string;
  try { specKey = normalizePriceSpec(raw); }
  catch (error) { throw new CatalogError(error instanceof Error ? error.message : "计费规格无效"); }
  if (capability === "text" && specKey !== "default") throw new CatalogError("文本计价使用默认规格");
  if (capability !== "video" && /(^|&)duration=/.test(specKey)) throw new CatalogError("只有视频规格支持时长条件");
  return specKey;
}

export function checkPriceSpec(model: string, capability: string, specKey: string, peers: { specKey: string }[]) {
  const candidates = [...peers, ...applicablePresets(model, capability, peers)];
  if (candidates.some(peer => priceSpecsAmbiguous(peer.specKey, specKey)))
    throw new CatalogError("此规格与已有条件重叠，请使用互斥条件或合并为更具体的规格");
  // Catalogs created before case normalization retain their original database key.
  const existing = peers.filter(peer => normalizePriceSpec(peer.specKey) === specKey);
  if (new Set(existing.map(peer => peer.specKey)).size > 1) throw new CatalogError("同一规格存在多个大小写版本，请先消除冲突", 409);
  return existing[0]?.specKey ?? specKey;
}
