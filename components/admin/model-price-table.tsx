"use client";

import { Fragment, useState } from "react";
import { ChevronDown, Pencil, Plus } from "lucide-react";
import { GroupLabel } from "./channel-group-select";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DataTable } from "@/components/ui/data-table";
import { TableCell, TableRow } from "@/components/ui/table";
import { capabilityLabels, pricePlanSummary, type ModelPricePlan } from "./model-price-plan";
import { specLabel, priceSource } from "./model-price-spec";

export function ModelPriceTable({ plans, search, multiplier, disabled, onEdit }: {
  plans: ModelPricePlan[]; search: string; multiplier: string; disabled: boolean;
  onEdit: (key: string, newSpec?: boolean) => void;
}) {
  const query = search.trim().toLowerCase();
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const groups = new Map<string, ModelPricePlan[]>();
  for (const plan of plans) {
    const group = groups.get(plan.family) ?? [];
    group.push(plan);
    groups.set(plan.family, group);
  }
  const filtered = [...groups.values()].filter(group => group.some(plan =>
    [plan.label, plan.model, plan.channel, plan.channelGroup.name, capabilityLabels[plan.capability], specLabel(plan.specKey)]
      .join(" ").toLowerCase().includes(query)));
  // Paginate whole models. A model's additional rates always stay with its default row.
  const renderRate = (plan: ModelPricePlan, details: string, open: boolean, toggle: () => void) => <TableRow key={plan.key} className="@max-3xl:grid @max-3xl:grid-cols-[minmax(0,1fr)_auto] @max-3xl:items-center @max-3xl:gap-y-2 @max-3xl:p-3 @max-3xl:[&_td]:p-0">
      <TableCell className="min-w-0 @3xl:max-w-56">
        <div className="truncate font-medium" title={plan.model}>{plan.label}</div>
        <div className="mt-1 truncate text-xs text-muted-foreground" title={plan.channel}>{plan.channel}</div>
        <div className="mt-1 text-xs"><GroupLabel group={plan.channelGroup} /></div>
      </TableCell>
      <TableCell className="whitespace-normal @max-3xl:col-span-2 @max-3xl:row-start-2 @3xl:max-w-40">
        <Badge variant="outline">{capabilityLabels[plan.capability]}</Badge>
        {details
          ? <button type="button" aria-label={plan.model + " 的 " + details} aria-expanded={open}
              onClick={toggle} className="ml-2 inline-flex items-center gap-0.5 text-xs font-medium text-primary hover:underline">
              {details}<ChevronDown className={"size-3.5 " + (open ? "rotate-180" : "")} />
            </button>
          : null}
        <span className="break-all text-xs text-muted-foreground @max-3xl:ml-2 @3xl:mt-1 @3xl:block">{specLabel(plan.specKey)}</span>
      </TableCell>
      <TableCell className="text-xs text-muted-foreground @max-3xl:justify-self-end">{!plan.available ? "不可用" : priceSource(plan)}</TableCell>
      <TableCell className="whitespace-normal text-xs leading-5 tabular-nums @max-3xl:col-span-2 @3xl:max-w-lg">
        {plan.legacy ? <span className="text-amber-800 dark:text-amber-300">请重新配置计费方式</span> : plan.disabled ? "—" : <>
          {plan.prices.length > 0 && <span className="text-muted-foreground @3xl:hidden">生效价 · </span>}
          <span className="font-medium">{plan.prices.length && plan.available ? pricePlanSummary(plan) : "—"}</span>
          {(!plan.available || Number(multiplier) !== 1 || Number(plan.channelGroup.multiplier) !== 1) && !!plan.prices.length && <div className="text-muted-foreground">基价 · {pricePlanSummary(plan, true)}</div>}
        </>}
      </TableCell>
      <TableCell className="w-px @max-3xl:col-span-2 @max-3xl:w-auto">
        <div className="flex items-center gap-1 @max-3xl:justify-end">
          <Button aria-label={`配置 ${plan.model} ${plan.channelGroup.name} ${plan.specKey === "default" ? "" : specLabel(plan.specKey) + " "}价格`}
            disabled={disabled} onClick={() => onEdit(plan.key)} size="sm" variant="outline" className="@max-3xl:h-8">
            <Pencil />{plan.disabled ? "重新启用" : plan.prices.length ? "编辑" : "配置"}
          </Button>
          {plan.capability !== "text" && plan.specKey === "default" &&
            <Button disabled={disabled} size="sm" variant="ghost" className="@max-3xl:h-8" onClick={() => { if (!open) toggle(); onEdit(plan.key, true); }}><Plus />新增规格</Button>}
        </div>
      </TableCell>
    </TableRow>;
  return <DataTable label="模型价格"
    className="@max-3xl:block @max-3xl:[&_thead]:sr-only @max-3xl:[&_tbody]:block @max-3xl:[&_tbody_tr]:h-auto"
    headers={["模型 / 渠道与分组", "能力 / 规格", "价格来源", "生效价（CNY） · 全站 " + multiplier + "×", "操作"]}
    empty={query ? "没有匹配的模型" : "请先在模型渠道中选择模型"}>
    {filtered.map(group => {
      group.sort((a, b) => Number(!!a.channelGroup.id) - Number(!!b.channelGroup.id)
        || a.channelGroup.sortOrder - b.channelGroup.sortOrder || a.channelGroup.name.localeCompare(b.channelGroup.name, "zh"));
      const key = group[0].family;
      const groupCount = new Set(group.map(plan => plan.group)).size;
      const specCount = new Set(group.map(plan => plan.specKey)).size;
      const details = [groupCount > 1 && groupCount + " 个分组", specCount > 1 && specCount + " 个规格"].filter(Boolean).join(" · ");
      const stateKey = query ? "search:" + key : key;
      const open = expanded[stateKey] ?? !!query;
      const toggle = () => setExpanded(current => ({ ...current, [stateKey]: !open }));
      return <Fragment key={key}>
        {(open ? group : group.slice(0, 1)).map((plan, index) => renderRate(plan, index ? "" : details, open, toggle))}
      </Fragment>;
    })}
  </DataTable>;
}
