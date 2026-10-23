"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { LoaderCircle, Pencil, Plus, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { AdminPage } from "./admin-page";
import { DataTable } from "@/components/ui/data-table";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { TableCell, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { capabilityLabels } from "./model-price-plan";

export type CatalogModelOption = { id: string; key: string; name: string; capabilities: string[]; enabled: boolean; version: number; _count?: { bindings: number }; priceSchemes?: Array<{ capability: string; specKey: string; version: number; active: boolean }> };
type Draft = { id?: string; key: string; name: string; capabilities: string[]; enabled: boolean; expectedVersion: number };
const empty: Draft = { key: "", name: "", capabilities: ["text"], enabled: true, expectedVersion: 0 };

export function ModelCatalogPage() {
  const [models, setModels] = useState<CatalogModelOption[]>([]);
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
      const response = await fetch("/api/model-catalog", { cache: "no-store" });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.message ?? "读取模型目录失败");
      setModels(payload.models);
    } catch (failure) { setError(failure instanceof Error ? failure.message : "读取失败"); }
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
  return <AdminPage title="模型目录" description="建立统一模型并绑定供应渠道。价格在统一模型上配置一次，绑定渠道共用。" actions={<Button onClick={() => edit()}><Plus />添加模型</Button>}>
    <div className="flex h-full min-h-0 min-w-0 flex-col gap-3">
      <div className="flex shrink-0 flex-wrap items-center gap-2"><Input className="max-w-sm" aria-label="搜索统一模型" placeholder="搜索模型名称或标识" value={search} onChange={event => setSearch(event.target.value)} /><Button variant="outline" disabled={loading} onClick={() => void load()}><RefreshCw className={loading ? "animate-spin" : ""} />刷新</Button><Link className="text-sm underline underline-offset-4" href="/admin/billing">配置模型价格</Link></div>
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      {loading ? <p role="status" className="flex items-center gap-2 py-8 text-sm text-muted-foreground"><LoaderCircle className="size-4 animate-spin" />正在加载模型目录…</p> : error ? null : <DataTable label="统一模型目录" headers={["模型", "能力", "绑定渠道", "状态 / 版本", "操作"]} empty="尚未建立统一模型" className="min-w-[640px]">
        {models.filter(model => `${model.name} ${model.key}`.toLowerCase().includes(search.toLowerCase())).map(model => <TableRow key={model.id}><TableCell><div className="max-w-64 truncate font-medium" title={model.name}>{model.name}</div><div className="max-w-64 truncate text-xs text-muted-foreground" title={model.key}>{model.key}</div></TableCell><TableCell>{model.capabilities.map(value => capabilityLabels[value] ?? value).join("、")}</TableCell><TableCell>{model._count?.bindings ?? 0}</TableCell><TableCell>{model.enabled ? "启用" : "停用"} · v{model.version}</TableCell><TableCell><Button variant="outline" size="sm" aria-label={`编辑 ${model.name}`} onClick={() => edit(model)}><Pencil />编辑</Button></TableCell></TableRow>)}
      </DataTable>}
    </div>
    <Dialog open={draft !== null} onOpenChange={open => { if (!open && !saving) { if (dirty) setDiscard(true); else setDraft(null); } }}><DialogContent className="flex max-h-[90dvh] flex-col"><DialogHeader><DialogTitle>{draft?.id ? "编辑统一模型" : "添加统一模型"}</DialogTitle><DialogDescription>模型标识用于稳定识别模型。上游名称在渠道中配置；同名模型需要明确确认后再绑定。</DialogDescription></DialogHeader>{draft ? <div className="grid min-h-0 gap-4 overflow-y-auto px-0.5"><div className="grid gap-2"><Label htmlFor="catalog-key">模型标识</Label><Input id="catalog-key" disabled={saving || !!draft.id} value={draft.key} placeholder="例如 story-text-v1" onChange={event => setDraft({ ...draft, key: event.target.value })} /></div><div className="grid gap-2"><Label htmlFor="catalog-name">显示名称</Label><Input id="catalog-name" disabled={saving} value={draft.name} onChange={event => setDraft({ ...draft, name: event.target.value })} /></div><fieldset className="grid gap-2"><legend className="mb-2 text-sm font-medium">模型能力</legend><div className="flex flex-wrap gap-x-4 gap-y-3">{Object.entries(capabilityLabels).map(([value, label]) => <label key={value} className="flex items-center gap-2 text-sm"><input type="checkbox" disabled={saving} checked={draft.capabilities.includes(value)} onChange={event => setDraft({ ...draft, capabilities: event.target.checked ? [...draft.capabilities, value] : draft.capabilities.filter(item => item !== value) })} />{label}</label>)}</div></fieldset><label className="flex items-center gap-2 text-sm"><input type="checkbox" disabled={saving} checked={draft.enabled} onChange={event => setDraft({ ...draft, enabled: event.target.checked })} />允许新请求使用此模型</label>{saveError ? <div className="grid gap-2"><p role="alert" className="text-sm text-destructive">{saveError}</p><Button variant="outline" onClick={() => void load()}>刷新目录以核对版本</Button><p className="text-xs text-muted-foreground">当前草稿保留；核对后关闭并重新打开模型以载入最新版本。</p></div> : null}</div> : null}<DialogFooter><Button variant="outline" disabled={saving} onClick={() => dirty ? setDiscard(true) : setDraft(null)}>取消</Button><Button disabled={saving || !draft?.key.trim() || !draft?.name.trim() || !draft?.capabilities.length} onClick={() => void save()}>{saving ? "保存中…" : "保存模型"}</Button></DialogFooter></DialogContent></Dialog>
    <AlertDialog open={discard} onOpenChange={setDiscard}><AlertDialogContent><AlertDialogHeader><AlertDialogTitle>放弃未保存的模型？</AlertDialogTitle><AlertDialogDescription>继续编辑可保留当前草稿。</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel>继续编辑</AlertDialogCancel><AlertDialogAction onClick={() => { setDiscard(false); setDraft(null); }}>放弃修改</AlertDialogAction></AlertDialogFooter></AlertDialogContent></AlertDialog>
  </AdminPage>;
}
