import { createHash } from "node:crypto";
import { prisma } from "@/lib/server/prisma";
import { parseCatalogPrice } from "./service";
import { billingTransaction } from "@/lib/billing/transaction";
import { CatalogError } from "./contract";

/** Read-only preview works before the additive schema migration is installed. */
export async function previewCatalogMigration() {
  const [bindings, prices] = await Promise.all([
    prisma.providerModel.findMany({ select: { id: true, channelId: true, modelId: true, name: true, modelType: true, capabilitiesJson: true,
      channel: { select: { providerKey: true, name: true } } }, orderBy: { id: "asc" } }),
    prisma.modelPrice.findMany({ orderBy: { id: "asc" } }),
  ]);
  const identities = new Map<string, { provider: string; model: string; bindingIds: string[]; channels: Array<{ id: string; name: string }>; capabilities: string[] }>();
  for (const binding of bindings) {
    const key = JSON.stringify([binding.channel.providerKey, binding.modelId]);
    const entry = identities.get(key) ?? { provider: binding.channel.providerKey, model: binding.modelId, bindingIds: [], channels: [], capabilities: [] };
    entry.bindingIds.push(binding.id);
    if (!entry.channels.some(channel => channel.id === binding.channelId)) entry.channels.push({ id: binding.channelId, name: binding.channel.name });
    let modalities: string[] = [];
    try { const stored = JSON.parse(binding.capabilitiesJson).modalities; if (Array.isArray(stored)) modalities = stored.filter((value): value is string => typeof value === "string"); } catch { /* Old rows may not have declared modalities. */ }
    entry.capabilities = [...new Set([...entry.capabilities, binding.modelType === "llm" ? "text" : binding.modelType, ...modalities])];
    identities.set(key, entry);
  }
  const entries = [...identities.values()].map(entry => {
    const hash = createHash("sha256").update(JSON.stringify([entry.provider, entry.model])).digest("hex");
    const schemes = entry.capabilities.map(capability => {
      const rates = prices.filter(price => price.active && price.provider === entry.provider && price.model === entry.model && price.capability === capability)
        .map(price => ({ unit: price.unit, unitPrice: price.unitPrice.toString() }));
      let issue: string | null = null;
      try { parseCatalogPrice({ catalogModelId: "migration-preview", capability, expectedVersion: 0, rates }); } catch { issue = rates.length ? "legacy_scheme_requires_review" : "price_missing"; }
      return { capability, rates, issue };
    });
    return { ...entry, catalogId: `legacy-${hash.slice(0, 32)}`, catalogKey: `legacy-${hash.slice(0, 24)}`, schemes,
      safeToApply: schemes.every(scheme => scheme.issue === null) };
  });
  const sameNames = [...new Set(entries.map(entry => entry.model))].flatMap(model => {
    const candidates = entries.filter(entry => entry.model === model);
    return candidates.length > 1 ? [{ model, providers: candidates.map(entry => entry.provider), priceConflict: new Set(candidates.map(entry => JSON.stringify(entry.schemes.map(scheme => ({ capability: scheme.capability, rates: scheme.rates }))))).size > 1 }] : [];
  });
  const stateHash = createHash("sha256").update(JSON.stringify({ bindings, prices })).digest("hex");
  return { stateHash, bindingCount: bindings.length, priceCount: prices.length, entries, sameNames,
    policy: "Keep each provider/model identity separate; cross-provider merging requires explicit administrator binding and pricing." };
}

export async function applyCatalogMigration(expectedHash: string) {
  const preview = await previewCatalogMigration();
  if (preview.stateHash !== expectedHash) throw new CatalogError("旧模型或价格已变化，请重新生成迁移预览", 409);
  let applied = 0;
  for (const entry of preview.entries.filter(entry => entry.safeToApply)) {
    const changed = await billingTransaction(async tx => {
      const unbound = await tx.providerModel.findMany({ where: { id: { in: entry.bindingIds }, catalogModelId: null }, include: { channel: true } });
      if (!unbound.length) return false;
      if (unbound.some(binding => binding.modelId !== entry.model || binding.channel.providerKey !== entry.provider)) throw new CatalogError("迁移中渠道映射发生变化，请重新预览", 409);
      // Lock source rows so a concurrent legacy price write cannot race this identity's cutover.
      await tx.$queryRaw`SELECT id FROM model_prices WHERE provider = ${entry.provider} AND model = ${entry.model} FOR UPDATE`;
      const currentPrices = await tx.modelPrice.findMany({ where: { provider: entry.provider, model: entry.model, active: true } });
      for (const scheme of entry.schemes) {
        const current = currentPrices.filter(price => price.capability === scheme.capability).map(price => `${price.unit}:${price.unitPrice}`).sort();
        const expected = scheme.rates.map(rate => `${rate.unit}:${rate.unitPrice}`).sort();
        if (JSON.stringify(current) !== JSON.stringify(expected)) throw new CatalogError("迁移中价格发生变化，请重新预览", 409);
      }
      const model = await tx.catalogModel.upsert({ where: { id: entry.catalogId }, create: {
        id: entry.catalogId, key: entry.catalogKey, name: `${entry.model} · ${entry.provider}`, capabilities: entry.capabilities,
      }, update: {} });
      for (const source of entry.schemes) {
        const key = { catalogModelId: model.id, capability: source.capability, specKey: "default" };
        const scheme = await tx.catalogPriceScheme.upsert({ where: { catalogModelId_capability_specKey: key }, create: key, update: {} });
        if (scheme.version === 0) {
          await tx.catalogPriceRevision.create({ data: { schemeId: scheme.id, version: 1, rates: source.rates, active: true } });
          await tx.catalogPriceScheme.update({ where: { id: scheme.id }, data: { version: 1, active: true } });
        }
      }
      await tx.providerModel.updateMany({ where: { id: { in: entry.bindingIds }, catalogModelId: null },
        data: { catalogModelId: model.id, bindingVersion: { increment: 1 } } });
      return true;
    });
    if (changed) applied++;
  }
  return { applied, pending: preview.entries.filter(entry => !entry.safeToApply), stateHash: preview.stateHash };
}
