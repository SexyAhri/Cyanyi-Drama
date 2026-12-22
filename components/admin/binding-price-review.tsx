"use client";

import { formatAmount } from "@/lib/billing/display";
import { TriangleAlert } from "lucide-react";
import { Decimal } from "@prisma/client/runtime/index-browser";
import type { BindingPreview, BindingScheme } from "@/lib/model-catalog/binding-contract";
import { scaledRates, TOKEN_PRICE_UNITS } from "@/lib/billing/pricing-contract";
import { GroupLabel } from "./channel-group-select";
import { capabilityLabels, priceUnitLabels } from "./model-price-plan";
import { specLabel } from "./model-price-spec";

type PriceCell = { base: string; amount: string; active: boolean; usesInput?: boolean };
type ComparisonRow = {
  capability: string; specKey: string; unit: string; current?: PriceCell; target?: PriceCell;
};
const tokenKeys: readonly string[] = TOKEN_PRICE_UNITS;

export function compareSchemes(current: BindingScheme[], target: BindingScheme[], global = "1", group = "1") {
  const rows = new Map<string, ComparisonRow>();
  const multiplier = new Decimal(global);
  for (const side of ["current", "target"] as const) {
    for (const scheme of side === "current" ? current : target) {
      const { capability, specKey, active } = scheme;
      const rates = scaledRates(scheme.rates, multiplier, group);
      rates.forEach(({ unit, unitPrice }, index) => {
        const key = JSON.stringify([capability, specKey, unit]);
        const row = rows.get(key) ?? { capability, specKey, unit };
        row[side] = { base: new Decimal(scheme.rates[index].unitPrice).toFixed(), amount: unitPrice, active };
        rows.set(key, row);
      });
    }
  }
  // priceUsage bills cache writes as normal input when only one side quotes them separately.
  for (const row of rows.values()) {
    if (row.unit !== "1m_cache_write_tokens") continue;
    const input = rows.get(JSON.stringify([row.capability, row.specKey, "1m_input_tokens"]));
    for (const side of ["current", "target"] as const) {
      if (!row[side] && input?.[side]) row[side] = { ...input[side], usesInput: true };
    }
  }
  return [...rows.values()].sort((a, b) => a.capability.localeCompare(b.capability) || a.specKey.localeCompare(b.specKey) || tokenKeys.indexOf(a.unit) - tokenKeys.indexOf(b.unit));
}

function priceChanged({ current, target }: ComparisonRow) {
  return current?.base !== target?.base || current?.active !== target?.active || current?.usesInput !== target?.usesInput;
}

export function priceImpact({ current, target }: ComparisonRow) {
  if (!target?.active) return current?.active && !target ? "不再单列" : "";
  if (!current?.active) return current ? "恢复计价" : "新增计价";
  const from = new Decimal(current.amount), to = new Decimal(target.amount);
  if (to.eq(from)) return "";
  if (from.isZero()) return "免费转收费";
  if (to.isZero()) return "改为免费";
  const ratio = to.div(from);
  if (ratio.gte(2) && ratio.isInteger()) return "现价的 " + ratio.toFixed() + " 倍";
  const percent = ratio.minus(1).abs().mul(100);
  const difference = percent.lt("0.01") ? "不足 0.01" : percent.lt(100) && percent.gt("99.99") ? "超过 99.99" : percent.toDecimalPlaces(2).toFixed();
  return (to.gt(from) ? "上调 " : "下调 ") + difference + "%";
}

function RateCell({ cell, highlight }: { cell?: PriceCell; highlight?: boolean }) {
  if (!cell) return <span role="cell" className="text-right text-muted-foreground">—</span>;
  return <span role="cell" className="min-w-0 text-right break-all">
    <span className={highlight ? "font-semibold" : undefined}>{cell.active ? "¥" + formatAmount(cell.amount) : "停用"}</span>
    {(!cell.active || cell.amount !== cell.base) && <span className="block text-muted-foreground">基价 ¥{formatAmount(cell.base)}</span>}
    {cell.usesInput && <span className="block text-muted-foreground">按输入价</span>}
  </span>;
}

export function BindingPriceReview({ preview, unbind, copyFrom, onCopyFrom, busy }: {
  preview: BindingPreview; unbind: boolean; copyFrom: string | null | undefined; onCopyFrom: (id: string | null) => void; busy?: boolean;
}) {
  const { catalog, channels, target } = preview;
  const sources = channels.filter(channel => channel.canCopy);
  const copy = sources.find(channel => channel.id === copyFrom);
  const prices = copy?.prices ?? catalog;
  const preset = catalog.some(scheme => scheme.preset);
  return <div className="grid min-w-0 gap-4">
    <div className="min-w-0 break-words">
      <div className="font-medium">{target.name}</div>
      {target.name !== target.key && <div className="text-xs text-muted-foreground">{target.key}</div>}
    </div>
    {!unbind && sources.length > 0 && <fieldset disabled={busy} className="grid min-w-0 gap-1">
      <legend className="mb-1 font-medium">绑定后共享的基价</legend>
      {sources.map(channel => <label key={channel.id} className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 hover:bg-muted">
        <input type="radio" name="price-source" checked={copyFrom === channel.id} onChange={() => onCopyFrom(channel.id)} className="accent-primary" />
        <span className="break-all">{sources.length === 1 && channels.length === 1 ? "沿用原渠道基价" : "沿用「" + channel.channelName + "」的基价"}
          {channels.length > 1 && <span className="text-xs text-muted-foreground"> · {channel.upstream}</span>}</span>
      </label>)}
      <label className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 hover:bg-muted">
        <input type="radio" name="price-source" checked={copyFrom === null} onChange={() => onCopyFrom(null)} className="accent-primary" />
        使用目录{!catalog.length ? "价格（暂未定价）" : preset ? "参考价" : "基价"}
      </label>
      {copy && <p className="text-xs leading-5 text-muted-foreground">把所选基价复制到目录，不含倍率。原渠道价格保留，解绑后恢复使用。</p>}
    </fieldset>}
    {channels.map(channel => {
      const onlySupported = (scheme: BindingScheme) => channel.capabilities.includes(scheme.capability);
      const before = unbind ? catalog.filter(onlySupported).map(scheme => target.enabled ? scheme : { ...scheme, active: false }) : channel.prices;
      const after = unbind ? channel.prices : prices.filter(onlySupported);
      const rows = compareSchemes(before, after, preview.globalMultiplier, channel.group.multiplier);
      const changed = rows.some(priceChanged);
      const missing = channel.capabilities.filter(cap => !after.some(scheme => scheme.capability === cap && scheme.active));
      const unavailable = !channel.enabled || !channel.group.enabled || !channel.selected;
      const pending = copyFrom === undefined;
      const result = unbind ? "解绑后" : copy ? "沿用后" : pending ? (preset ? "目录参考价" : "目录价") : "绑定后";
      const warning = missing.length
        ? `${pending ? "目录的" : ""}${missing.map(cap => capabilityLabels[cap]).join("、")}没有可用价格，配置前无法发起新请求。`
        : unbind && !target.enabled && !unavailable ? "目录模型已停用。解绑后，此渠道将按原渠道价格恢复可用。"
        : !pending && changed ? "基价或计费方式会变化，已提交的任务仍用原价。" : "";
      return <section key={channel.id} className="grid min-w-0 gap-2" aria-label={channel.channelName + " 单价对比"}>
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
          <strong className="break-all">{channel.channelName}</strong>
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
            <span>全站 {preview.globalMultiplier}×</span><GroupLabel group={channel.group} />
          </div>
        </div>
        {channel.upstream !== target.key && <div className="break-all text-xs text-muted-foreground">{channel.upstream} · 上游标识不变</div>}
        {!!rows.length && <div className="min-w-0 rounded-md bg-muted/40 py-1 text-xs tabular-nums" role="table" aria-label="生效单价和基价对比">
          <div className="grid grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)] gap-2 px-2 py-1.5 text-muted-foreground" role="row">
            <span role="columnheader">计费单位</span><span role="columnheader" className="text-right">{unavailable ? "当前方案" : "当前单价"}</span>
            <span role="columnheader" className="text-right">{result}</span>
          </div>
          {rows.map(row => {
            const impact = priceImpact(row);
            const increase = row.target?.active && row.current?.active && new Decimal(row.target.amount).gt(row.current.amount);
            return <div key={JSON.stringify([row.capability, row.unit, row.specKey])} role="row"
              className="grid grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)] gap-2 px-2 py-1.5 break-words">
              <span role="cell">{channel.capabilities.length > 1 ? capabilityLabels[row.capability] + " · " : ""}
                {row.specKey !== "default" && <span className="block">{specLabel(row.specKey)}</span>}{priceUnitLabels[row.unit] ?? row.unit}
                {impact && <span className={increase ? "block font-medium text-amber-800 dark:text-amber-300" : "block text-muted-foreground"}>{impact}</span>}
              </span>
              <RateCell cell={row.current} />
              <RateCell cell={row.target} highlight={priceChanged(row)} />
            </div>;
          })}
        </div>}
        {warning && <div className="flex gap-2 text-xs leading-5 text-amber-800 dark:text-amber-300">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" />
          <p>{warning}</p>
        </div>}
        {unavailable && <p className="text-xs text-muted-foreground">当前渠道、分组或上游模型未启用，此操作不会将其启用。</p>}
      </section>;
    })}
  </div>;
}
