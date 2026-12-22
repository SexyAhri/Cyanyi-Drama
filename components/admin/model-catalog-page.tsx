"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { CircleDollarSign, Import, Link2, Pencil, Plus, RefreshCw, Search } from "lucide-react";
import { toast } from "sonner";
import { indexBindings, supportsBinding, type BindingChoice, type CatalogChoice } from "@/lib/model-catalog/binding-contract";
import { CatalogBindingsDialog, bindingsPath } from "./catalog-bindings-dialog";
import { modelAdminApi, requestError } from "./model-admin-api";
import type { BindingDirectory } from "./catalog-binding-picker";
import { DataTable } from "@/components/ui/data-table";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { TableCell, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { capabilityLabels } from "./model-price-plan";

export type CatalogModelOption = CatalogChoice & { _count?: { bindings: number }; priceSchemes?: Array<{ capability: string; specKey: string; version: number; active: boolean }> };
type Draft = { id?: string; key: string; name: string; capabilities: string[]; enabled: boolean; expectedVersion: number };
const empty: Draft = { key: "", name: "", capabilities: ["text"], enabled: true, expectedVersion: 0 };

export function ModelCatalogPage() {
  const [models, setModels] = useState<CatalogModelOption[]>([]);
  const [choices, setChoices] = useState<BindingChoice[]>([]);
  const [binding, setBinding] = useState<{ catalogId?: string } | null>(null);
  const { bound, available } = useMemo(() => indexBindings(choices), [choices]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [original, setOriginal] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [discard, setDiscard] = useState(false);
  const dirty = draft !== null && JSON.stringify(draft) !== original;
  const load = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const payload = await modelAdminApi<BindingDirectory>(bindingsPath);
      setModels(payload.models);
      setChoices(payload.choices);
    } catch (failure) { setError(requestError(failure)); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    if (!dirty) return;
    const prevent = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", prevent);
    return () => window.removeEventListener("beforeunload", prevent);
  }, [dirty]);
  const edit = (model?: CatalogModelOption) => {
    const next = model ? { id: model.id, key: model.key, name: model.name, capabilities: model.capabilities, enabled: model.enabled, expectedVersion: model.version } : { ...empty };
    setDraft(next); setOriginal(JSON.stringify(next)); setSaveError("");
  };
  async function save() {
    if (!draft || saving) return;
    setSaving(true); setSaveError("");
    try {
      const response = await fetch("/api/model-catalog", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(draft) });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.message ?? "保存失败");
      setDraft(null); toast.success("统一模型已保存"); await load();
    } catch (failure) { setSaveError(failure instanceof Error ? failure.message : "保存失败"); }
    finally { setSaving(false); }
  }
  const term = search.trim().toLowerCase();
  const visible = models.filter(model => !term || [model.name, model.key].some(value => value.toLowerCase().includes(term))
    || bound.get(model.id)?.some(row => [row.channelName, row.upstream].some(value => value.toLowerCase().includes(term))));
  return <section aria-label="模型目录" className="flex h-full min-h-0 min-w-0 flex-col gap-3 overflow-hidden px-3 pt-4 sm:px-6">
    <div className="flex shrink-0 flex-wrap items-center gap-2">
      <div className="relative min-w-0 basis-[calc(100%-2.75rem)] sm:max-w-sm sm:min-w-44 sm:flex-1">
        <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input className="pl-8" type="search" aria-label="搜索统一模型" placeholder="模型、标识或已绑定渠道"
          value={search} onChange={event => setSearch(event.target.value)} />
      </div>
      <Button variant="outline" size="icon" title="刷新" aria-label="刷新" disabled={loading} onClick={() => void load()}><RefreshCw className={loading ? "animate-spin" : ""} /></Button>
      <Link className={buttonVariants({ variant: "ghost", className: "max-sm:px-2" })} href="/admin/billing" title="配置模型价格">
        <CircleDollarSign /><span className="hidden md:inline">配置模型价格</span><span className="md:hidden">计费</span>
      </Link>
      <div className="ml-auto flex gap-2">
        <Button variant="outline" onClick={() => edit()}><Plus />手动添加</Button>
        <Button onClick={() => setBinding({})} disabled={loading || !!error}><Import />从渠道导入</Button>
      </div>
    </div>
    {error && <div role="alert" className="flex items-center gap-2 text-sm text-destructive">{error}
      <Button size="sm" variant="outline" onClick={() => void load()}>重试</Button></div>}
    <DataTable label="统一模型目录" loading={loading}
      headers={["模型", "能力", "渠道", "状态", <span key="actions" className="block pr-2 text-right">操作</span>]}
      empty={error ? "暂时无法加载目录" : term ? "未找到匹配的目录模型" : "从渠道导入已选模型，或手动添加"}
      className="table-fixed [&_th:last-child]:w-44 max-sm:[&_th:last-child]:w-[8.5rem] md:[&_th:nth-child(2)]:w-[15%] md:[&_th:nth-child(4)]:w-24 max-md:[&_tr>:nth-child(2)]:hidden max-md:[&_tr>:nth-child(4)]:hidden max-sm:[&_tr>:nth-child(3)]:hidden">
      {visible.map(model => {
        const bindings = bound.get(model.id) ?? [];
        const candidates = (available.get(model.key) ?? []).filter(item => supportsBinding(model, item));
        const names = [...new Map(bindings.map(row => [row.channelId, row.channelName])).values()];
        const capabilities = model.capabilities.map(value => capabilityLabels[value] ?? value).join("、");
        const summary = names.length ? names.join("、") : "未绑定";
        const hint = candidates.length > 0 && model.enabled ? `${candidates.length} 个同标识候选` : "";
        const status = model.enabled ? "启用" : "停用";
        const label = bindings.length ? "管理绑定" : "绑定渠道";
        return <TableRow key={model.id}>
          <TableCell>
            <p className="truncate font-medium" title={model.name}>{model.name}</p>
            {model.name !== model.key && <p className="mt-1 truncate text-xs text-muted-foreground" title={model.key}>{model.key}</p>}
            <p className="mt-1 truncate text-xs text-muted-foreground md:hidden">{capabilities} · {status} · v{model.version}</p>
            <div className="mt-1 truncate text-xs sm:hidden" title={summary}>{names.length ? names.length + " 个渠道" : "未绑定"}{hint && " · " + hint}</div>
          </TableCell>
          <TableCell className="whitespace-normal">{capabilities}</TableCell>
          <TableCell>
            <div className={names.length ? "truncate" : "text-muted-foreground"} title={summary}>{summary}</div>
            {hint && <div className="mt-0.5 text-xs text-primary">{hint}</div>}
          </TableCell>
          <TableCell><span className={!model.enabled ? "text-muted-foreground" : ""}>{status}</span>
            <span className="ml-2 text-xs text-muted-foreground">v{model.version}</span></TableCell>
          <TableCell>
            <div className="flex items-center justify-end gap-1">
              <Button size="sm" disabled={loading || !!error || (!model.enabled && !bindings.length)} variant="outline" aria-label={label + " " + model.name}
                onClick={() => setBinding({ catalogId: model.id })}><Link2 />{label}</Button>
              <Button size="icon-sm" variant="ghost" aria-label={`编辑 ${model.name}`} title="编辑模型" onClick={() => edit(model)}><Pencil /></Button>
            </div>
          </TableCell>
        </TableRow>;
      })}
    </DataTable>
    {binding && <CatalogBindingsDialog catalogId={binding.catalogId} initial={{ models, choices }}
      onClose={() => setBinding(null)} onChanged={() => { setBinding(null); setSearch(""); void load(); }} />}
    <Dialog open={draft !== null} onOpenChange={open => { if (!open && !saving) { if (dirty) setDiscard(true); else setDraft(null); } }}><DialogContent className="flex max-h-[90dvh] flex-col"><DialogHeader><DialogTitle>{draft?.id ? "编辑统一模型" : "添加统一模型"}</DialogTitle><DialogDescription>{draft?.id ? "模型标识创建后不可修改。" : "手动创建后需另行绑定渠道。"}</DialogDescription></DialogHeader>{draft ? <div className="grid min-h-0 gap-4 overflow-y-auto px-0.5"><div className="grid gap-2"><Label htmlFor="catalog-key">模型标识</Label><Input id="catalog-key" disabled={saving || !!draft.id} value={draft.key} placeholder="例如 story-text-v1" onChange={event => setDraft({ ...draft, key: event.target.value })} /></div><div className="grid gap-2"><Label htmlFor="catalog-name">显示名称</Label><Input id="catalog-name" disabled={saving} value={draft.name} onChange={event => setDraft({ ...draft, name: event.target.value })} /></div><fieldset className="grid gap-2"><legend className="mb-2 text-sm font-medium">模型能力</legend><div className="flex flex-wrap gap-x-4 gap-y-3">{Object.entries(capabilityLabels).map(([value, label]) => <label key={value} className="flex items-center gap-2 text-sm"><input type="checkbox" disabled={saving} checked={draft.capabilities.includes(value)} onChange={event => setDraft({ ...draft, capabilities: event.target.checked ? [...draft.capabilities, value] : draft.capabilities.filter(item => item !== value) })} />{label}</label>)}</div></fieldset><label className="flex items-center gap-2 text-sm"><input type="checkbox" disabled={saving} checked={draft.enabled} onChange={event => setDraft({ ...draft, enabled: event.target.checked })} />允许新请求使用此模型</label>{saveError ? <div className="grid gap-2"><p role="alert" className="text-sm text-destructive">{saveError}</p><Button variant="outline" onClick={() => void load()}>刷新目录以核对版本</Button><p className="text-xs text-muted-foreground">当前草稿已保留，重新打开模型可读取最新版本。</p></div> : null}</div> : null}<DialogFooter><Button variant="outline" disabled={saving} onClick={() => dirty ? setDiscard(true) : setDraft(null)}>取消</Button><Button disabled={saving || !draft?.key.trim() || !draft?.name.trim() || !draft?.capabilities.length} onClick={() => void save()}>{saving ? "保存中…" : "保存模型"}</Button></DialogFooter></DialogContent></Dialog>
    <AlertDialog open={discard} onOpenChange={setDiscard}><AlertDialogContent><AlertDialogHeader><AlertDialogTitle>放弃未保存的模型？</AlertDialogTitle><AlertDialogDescription>继续编辑可保留当前草稿。</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel>继续编辑</AlertDialogCancel><AlertDialogAction onClick={() => { setDiscard(false); setDraft(null); }}>放弃修改</AlertDialogAction></AlertDialogFooter></AlertDialogContent></AlertDialog>
  </section>;
}
