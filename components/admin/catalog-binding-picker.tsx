"use client";

import { useMemo, useState } from "react";
import { ChevronRight, Search, Unlink } from "lucide-react";
import Link from "next/link";
import { Button, buttonVariants } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { indexBindings, supportsBinding, type BindingChoice, type CatalogChoice } from "@/lib/model-catalog/binding-contract";
import { GroupLabel } from "./channel-group-select";
import { capabilityLabels } from "./model-price-plan";

export type BindingDirectory = { choices: BindingChoice[]; models: CatalogChoice[] };

const abilities = (items: BindingChoice[]) =>
  [...new Set(items.flatMap(item => item.capabilities))].map(cap => capabilityLabels[cap] ?? cap).join("、");

export function ImportSource({ directory, onPick }: { directory: BindingDirectory; onPick: (upstream: string) => void }) {
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(60);
  const { available } = useMemo(() => indexBindings(directory.choices), [directory.choices]);
  const byKey = useMemo(() => new Map(directory.models.map(item => [item.key, item])), [directory.models]);
  const search = query.trim().toLowerCase();
  const options = [...available].filter(([key, items]) => key.toLowerCase().includes(search) || items.some(item => item.channelName.toLowerCase().includes(search)));
  if (!available.size) return <div className="grid justify-items-start gap-3 py-3">
    <p>渠道中没有已选且未绑定的模型。</p>
    <Link className={buttonVariants({ variant: "outline", size: "sm" })} href="/admin/channels">前往模型渠道选择模型</Link>
  </div>;
  return <div className="grid min-w-0 gap-2">
    <ModelSearch value={query} onChange={value => { setLimit(60); setQuery(value); }} />
    <div className="text-xs text-muted-foreground">可导入的上游模型 · {options.length}</div>
    {!options.length && <p className="py-4 text-muted-foreground">没有匹配的渠道或模型</p>}
    {options.slice(0, limit).map(([key, items]) => {
      const match = byKey.get(key);
      const names = [...new Map(items.map(item => [item.channelId, item.channelName])).values()];
      return <button type="button" className="flex min-w-0 items-center gap-2 rounded-lg px-2 py-2 text-left hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
        key={key} onClick={() => onPick(key)}>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium" title={key}>{key}</span>
          <span className="mt-1 block truncate text-xs text-muted-foreground">{abilities(items)} · {names.length > 2 ? names.slice(0, 2).join("、") + ` 等 ${names.length} 个渠道` : names.join("、")}</span>
        </span>
        <span className="shrink-0 text-xs text-muted-foreground">{match ? "已有目录，去绑定" : "新建并绑定"}</span>
        <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
      </button>;
    })}
    {options.length > limit && <Button variant="ghost" onClick={() => setLimit(value => value + 60)}>显示更多</Button>}
  </div>;
}

function ModelSearch({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return <div className="relative min-w-0">
    <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
    <Input type="search" className="pl-8" aria-label="查找渠道或上游标识" placeholder="搜索渠道或上游模型标识" value={value} onChange={event => onChange(event.target.value)} />
  </div>;
}

export function ImportTarget({ models, currentId, onChange, draft, onEdit }: {
  models: CatalogChoice[]; currentId: string; onChange: (id: string) => void;
  draft: { key: string; name: string }; onEdit: (value: { key: string; name: string }) => void;
}) {
  const current = models.find(model => model.id === currentId);
  const duplicate = models.find(model => model.key === draft.key.trim());
  return <div className="grid min-w-0 gap-3">
    <Label htmlFor="catalog-target">绑定到</Label>
    <Select value={currentId} onValueChange={id => { if (id) onChange(id); }}>
      <SelectTrigger className="w-full" id="catalog-target">
        <SelectValue className="truncate">{current ? current.name + (current.name !== current.key ? " · " + current.key : "") : "新建目录模型"}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="create">新建目录模型</SelectItem>
        {models.map(model => <SelectItem key={model.id} value={model.id} disabled={!model.enabled}>
          {model.name}{model.name !== model.key ? " · " + model.key : ""}{!model.enabled && "（已停用）"}
        </SelectItem>)}
      </SelectContent>
    </Select>
    {currentId === "create" && <>
      <div className="grid min-w-0 gap-3 sm:grid-cols-2">
        <div className="grid min-w-0 gap-2"><Label htmlFor="import-key">模型标识</Label>
          <Input id="import-key" maxLength={120} value={draft.key} onChange={event => onEdit({ ...draft, key: event.target.value })} /></div>
        <div className="grid min-w-0 gap-2"><Label htmlFor="import-name">显示名称</Label>
          <Input id="import-name" maxLength={200} value={draft.name} onChange={event => onEdit({ ...draft, name: event.target.value })} /></div>
      </div>
      {duplicate && <p role="alert" className="text-sm text-destructive">标识已存在。<Button variant="link" size="sm" onClick={() => onChange(duplicate.id)}>绑定已有模型</Button></p>}
    </>}
  </div>;
}

function ChoiceInfo({ row, reason }: { row: BindingChoice; reason?: string }) {
  return <span className="min-w-0 flex-1">
    <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
      <span className="truncate font-medium" title={row.channelName}>{row.channelName}</span>
      <span className="min-w-0 text-xs text-muted-foreground"><GroupLabel group={row.group} /></span>
    </span>
    <span className="mt-1 block break-all text-xs text-muted-foreground">{row.upstream} · {abilities([row])}
      {!row.enabled ? " · 渠道停用" : !row.selected ? " · 未选用" : ""}</span>
    {reason && <span className="block text-xs text-destructive">{reason}</span>}
  </span>;
}

export function BindingPicker({ directory, target, source, bindingId, ids, onIds, onUnbind }: {
  directory: BindingDirectory; target?: CatalogChoice; source?: string; bindingId?: string;
  ids: string[]; onIds: (ids: string[]) => void; onUnbind: (id: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(60);
  const search = query.trim().toLowerCase();
  const choices = directory.choices.filter(row => (!bindingId || row.id === bindingId) && (!source || source === row.upstream));
  const bound = target ? choices.filter(row => row.catalogModelId === target.id) : [];
  const candidates = choices.filter(row => row.selected && !row.catalogModelId);
  const matching = candidates.filter(row => !search || [row.channelName, row.upstream, row.group.name].some(value => value.toLowerCase().includes(search)));
  const same = matching.filter(row => row.upstream === target?.key);
  const others = matching.filter(row => row.upstream !== target?.key && (!target || supportsBinding(target, row)));
  const selected = new Set(ids);
  const chosen = candidates.filter(row => selected.has(row.id));
  const option = (row: BindingChoice) => {
    const incompatible = target && !supportsBinding(target, row);
    return <label key={row.id} className="flex min-w-0 cursor-pointer items-center gap-3 rounded-md px-2 py-2 hover:bg-muted has-aria-checked:bg-muted/70">
      <Checkbox aria-label={`选择 ${row.channelName} ${row.upstream}`} disabled={incompatible || target?.enabled === false}
        checked={selected.has(row.id)} onCheckedChange={checked => onIds(checked ? [...ids, row.id] : ids.filter(id => row.id !== id))} />
      <ChoiceInfo row={row} reason={incompatible ? "目录能力不匹配" : undefined} />
    </label>;
  };
  return <div className="grid min-w-0 gap-3">
    {target && !target.enabled && <p className="text-destructive">目录模型已停用，请先启用后再绑定。</p>}
    {!!bound.length && <div className="grid min-w-0 gap-1">
      <div className="text-xs text-muted-foreground">已绑定 · {bound.length}</div>
      {bound.map(row => <div key={row.id} className="flex min-w-0 items-center gap-2 rounded-md bg-muted/40 px-2 py-2">
        <ChoiceInfo row={row} />
        <Button size="sm" variant="ghost" aria-label={`解绑 ${row.channelName} ${row.upstream}`} onClick={() => onUnbind(row.id)}><Unlink />解绑</Button>
      </div>)}
    </div>}
    {!bindingId && !source && candidates.length > 0 && <ModelSearch value={query} onChange={value => { setQuery(value); setLimit(60); }} />}
    {same.length > 0 && <div className="grid min-w-0 gap-1">
      <div className="text-xs font-medium text-primary">标识相同 · {same.length}</div>
      {same.map(option)}
    </div>}
    {others.length > 0 && <div className="grid min-w-0 gap-1">
      <div className="text-xs text-muted-foreground">{source || bindingId ? "上游渠道" : "其他兼容模型"} · {others.length}</div>
      {others.slice(0, limit).map(option)}
      {others.length > limit && <Button variant="ghost" onClick={() => setLimit(value => value + 60)}>显示更多</Button>}
    </div>}
    {!same.length && !others.length && (!bindingId || !bound.length) && <div className="grid justify-items-start gap-2 py-2 text-muted-foreground">
      <span>{search ? "没有匹配的上游模型" : source || bindingId ? "此目录模型与上游能力不匹配，请选择其他目录模型。" : "没有其他未绑定且能力匹配的模型"}</span>
      {!candidates.length && !search && <Link className="underline underline-offset-4" href="/admin/channels">前往模型渠道选择模型</Link>}
    </div>}
    {!!chosen.length && <div className="text-xs text-muted-foreground">已选 {chosen.length} 项 · {abilities(chosen)}</div>}
  </div>;
}
