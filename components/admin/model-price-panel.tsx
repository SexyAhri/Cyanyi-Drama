"use client";

import { formatAmount } from "@/lib/billing/display";
import { useEffect, useMemo, useRef, useState } from "react";
import { LoaderCircle, Save, Search, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogContent, AlertDialogHeader, AlertDialogTitle, AlertDialogDescription, AlertDialogFooter, AlertDialogCancel, AlertDialogAction } from "@/components/ui/alert-dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ChannelGroupSelect } from "./channel-group-select";
import { ModelPriceTable } from "./model-price-table";
import { ModelPriceMultiplier } from "./model-price-multiplier";
import { ModelPriceSpec, specLabel, specFromFields } from "./model-price-spec";
import { CAPABILITY_BILLING_UNITS, type ModelPriceEntry } from "@/lib/billing/pricing-contract";
import { modelPricePlans, draftForPlan, draftRates, pricePlanSummary, capabilityLabels, priceUnitLabels, type PriceChannel, type PriceDraft } from "./model-price-plan";
import type { CatalogModelOption } from "./model-catalog-page";
import { normalizePriceSpec } from "@/lib/model-catalog/specification";

export function ModelPricePanel({ channels, prices, multiplier, onChange, catalogModels = [] }: {
  channels: PriceChannel[]; prices: ModelPriceEntry[]; multiplier: string;
  onChange: (prices: ModelPriceEntry[], multiplier: string) => void; catalogModels?: CatalogModelOption[];
}) {
  const plans = useMemo(() => modelPricePlans(channels, prices, catalogModels), [channels, prices, catalogModels]);
  const [groupFilter, setGroupFilter] = useState("all");
  const groups = useMemo(() => [...new Map(plans.map(p => [p.channelGroup.id, p.channelGroup])).values()]
    .filter(group => !!group.id).sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, "zh")), [plans]);
  const activeGroup = groupFilter === "default" || groups.some(group => group.id === groupFilter) ? groupFilter : "all";
  const visible = activeGroup === "all" ? plans : plans.filter(p => (p.channelGroup.id ?? "default") === activeGroup);
  const [search, setSearch] = useState("");
  const [selectedKey, setSelectedKey] = useState("");
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<PriceDraft>({ mode: "tokens", values: {} });
  const [initial, setInitial] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [confirm, setConfirm] = useState<"discard" | "disable" | null>(null);
  const [sample, setSample] = useState({ input: "100000", cached: "20000", output: "10000" });
  const [editingVersion, setEditingVersion] = useState(0);
  const [conditions, setConditions] = useState<Record<string, string>>({});
  const [refreshError, setRefreshError] = useState("");
  const [creatingSpec, setCreatingSpec] = useState(false);
  const [preview, setPreview] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState("");
  const previewGeneration = useRef(0);
  const selected = plans.find(plan => plan.key === selectedKey);
  useEffect(() => { previewGeneration.current++; setPreview(null); setPreviewError(""); },
    [draft, sample, multiplier, selectedKey, selected?.channelGroup.multiplier]);
  const sharedGroups = new Set(plans.filter(plan => plan.family === selected?.family).map(plan => plan.group)).size;
  const unpriced = visible.filter(plan => !plan.prices.length && [plan.label, plan.model, plan.channel, plan.channelGroup.name, specLabel(plan.specKey)]
    .join(" ").toLowerCase().includes(search.trim().toLowerCase()));
  const dirty = open && (JSON.stringify(draft) !== initial || (creatingSpec && Object.values(conditions).some(Boolean)));
  const siblings = plans.filter(plan => plan.group === selected?.group);
  const field = (unit: string, value: string) => {
    setError("");
    setDraft(current => ({ ...current, values: { ...current.values, [unit]: value } }));
  };
  const edit = (key: string, newSpec = false) => {
    const plan = plans.find(plan => plan.key === key);
    if (!plan) return;
    const next = draftForPlan(plan);
    setSelectedKey(key); setDraft(next); setInitial(JSON.stringify(next)); setError(""); setOpen(true);
    setCreatingSpec(newSpec); setConditions({});
    setEditingVersion(newSpec ? 0 : plan.priceVersion ?? 0);
  };
  useEffect(() => {
    if (!dirty) return;
    const prevent = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", prevent);
    return () => window.removeEventListener("beforeunload", prevent);
  }, [dirty]);
  async function reloadPrices() {
    const payload = await readJson(await fetch("/api/billing/prices", { cache: "no-store" }));
    onChange(payload.prices, String(payload.multiplier));
    setRefreshError("");
  }
  async function afterSave(message: string) {
    setConfirm(null);
    setOpen(false);
    try { await reloadPrices(); toast.success(message); }
    catch { setRefreshError(message + "，价格列表刷新失败，请重新加载。"); }
  }
  async function saveMultiplier(value: string) {
    setSaving(true);
    try {
      await readJson(await fetch("/api/billing/prices", {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ multiplier: value }),
      }));
      await afterSave("统一倍率已保存");
    } finally { setSaving(false); }
  }
  async function save() {
    if (!selected || saving) return;
    const rates = draftRates(draft);
    if (rates.some(rate => String(rate.unitPrice).trim() === "" || !Number.isFinite(Number(rate.unitPrice)) || Number(rate.unitPrice) < 0)) {
      setError("请完整填写所有必填价格，免费请明确填 0。"); return;
    }
    setSaving(true); setError("");
    try {
      const specKey = creatingSpec ? specFromFields(conditions) : normalizePriceSpec(selected.specKey);
      if (creatingSpec && siblings.some(sibling => normalizePriceSpec(sibling.specKey) === specKey))
        throw new Error("该规格已存在，请在对应规格上编辑价格。");
      const identity = selected.catalogModelId
        ? { catalogModelId: selected.catalogModelId, expectedVersion: editingVersion }
        : { provider: selected.provider, model: selected.model };
      await readJson(await fetch("/api/billing/prices", {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...identity, specKey, capability: selected.capability, rates }),
      }));
      await afterSave("模型价格方案已保存");
    } catch (failure) { setError(failure instanceof Error ? failure.message : "保存失败，请重试"); }
    finally { setSaving(false); }
  }
  async function disable() {
    if (!selected || saving) return;
    setSaving(true); setError("");
    try {
      const params = new URLSearchParams({ capability: selected.capability, specKey: selected.specKey });
      if (selected.catalogModelId) {
        params.set("catalogModelId", selected.catalogModelId);
        params.set("expectedVersion", String(editingVersion));
      } else {
        params.set("provider", selected.provider);
        params.set("model", selected.model);
      }
      await readJson(await fetch("/api/billing/prices?" + params, { method: "DELETE" }));
      await afterSave("价格方案已停用");
    } catch (failure) { setError(failure instanceof Error ? failure.message : "停用失败，请重试"); setConfirm(null); }
    finally { setSaving(false); }
  }
  async function calculatePreview() {
    const generation = previewGeneration.current;
    setPreviewLoading(true); setPreview(null); setPreviewError("");
    try {
      if (Object.values(sample).some(value => value.trim() === "")) throw new Error("请完整填写用量");
      const result = await readJson(await fetch("/api/billing/prices/preview", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ groupId: selected?.channelGroup.id, rates: draftRates(draft), usage: { inputTokens: Number(sample.input), outputTokens: Number(sample.output), cachedInputTokens: Number(sample.cached) } }) }));
      if (generation === previewGeneration.current) setPreview(result.amount);
    } catch (failure) { if (generation === previewGeneration.current) setPreviewError(failure instanceof Error ? failure.message : "试算失败"); }
    finally { setPreviewLoading(false); }
  }
  if (refreshError) return <div className="flex flex-wrap items-center gap-2">
    <p role="alert" className="text-sm text-destructive">{refreshError}</p>
    <Button variant="outline" disabled={saving} onClick={async () => {
      setSaving(true);
      try { await reloadPrices(); }
      catch (failure) { setRefreshError(failure instanceof Error ? failure.message : "读取失败，请重试"); }
      finally { setSaving(false); }
    }}>重新加载</Button>
  </div>;
  return <div className="@container flex h-full min-h-0 min-w-0 flex-col gap-3 overflow-hidden">
    <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
      <ModelPriceMultiplier key={multiplier} multiplier={multiplier} disabled={saving} onSave={saveMultiplier} />
      <div className="flex min-w-0 flex-1 flex-wrap items-center justify-end gap-2 @max-5xl:basis-full">
        {!!groups.length && <ChannelGroupSelect all label="按渠道分组筛选价格" groups={groups} value={activeGroup}
          onChange={setGroupFilter} className="w-44 @max-md:flex-1" />}
        <div className="relative min-w-36 flex-1 @3xl:max-w-72 @max-md:order-first @max-md:basis-full">
          <Search className="pointer-events-none absolute top-2 left-3 size-4 text-muted-foreground" />
          <Input aria-label="搜索模型或渠道" className="pl-9" placeholder="搜索模型、渠道或规格" value={search} onChange={event => setSearch(event.target.value)} />
        </div>
        {!!unpriced.length && <Button disabled={saving} variant="outline" onClick={() => edit(unpriced[0].key)}>配置未定价项 ({unpriced.length})</Button>}
      </div>
    </div>
    <ModelPriceTable plans={visible} search={search} multiplier={multiplier} disabled={saving} onEdit={edit} />
    <Dialog open={open} onOpenChange={next => { if (saving) return; if (!next && dirty) setConfirm("discard"); else setOpen(next); }}>
      <DialogContent className="flex max-h-[90dvh] flex-col sm:max-w-3xl" showCloseButton={!saving}>
        <DialogHeader className="min-w-0 shrink-0 pr-6">
          <DialogTitle>{creatingSpec ? "新增规格" : "配置模型价格"}</DialogTitle>
          <DialogDescription className="break-all">{selected?.label} · {selected?.channel} · {selected && capabilityLabels[selected.capability]}{selected && !creatingSpec && " · " + specLabel(selected.specKey)}</DialogDescription>
        </DialogHeader>
        <div className="grid min-h-0 grid-cols-1 gap-4 overflow-y-auto px-0.5 py-1">
          {selected?.legacy && !creatingSpec ? <p className="rounded-md border border-amber-500/30 bg-amber-500/5 p-3 text-sm">原方案为「{pricePlanSummary(selected, true)}」。字符价无法准确换算为 Token 价，请重新填写。保存后整体替换旧方案，历史账单不变。</p> : null}
          {selected && <ModelPriceSpec plan={selected} siblings={siblings} creating={creatingSpec} values={conditions} disabled={saving}
            onValues={values => { setConditions(values); setError(""); }}
            onDraft={values => { setDraft(values); setError(""); }} />}
          <div className="grid min-w-0 gap-2"><Label htmlFor="pricing-mode">基价计费方式</Label><Select disabled={saving} value={draft.mode} onValueChange={value => value && setDraft(current => ({ ...current, mode: value }))}><SelectTrigger id="pricing-mode" className="w-full"><SelectValue>{draft.mode === "tokens" ? "按 Token（每百万 Token）" : `按${priceUnitLabels[draft.mode] ?? draft.mode}`}</SelectValue></SelectTrigger><SelectContent>{(selected?.capability === "text" ? ["tokens", "request"] : CAPABILITY_BILLING_UNITS[selected?.capability ?? "image"]).map(unit => <SelectItem key={unit} value={unit}>{unit === "tokens" ? "按 Token（每百万 Token）" : `按${priceUnitLabels[unit] ?? unit}`}</SelectItem>)}</SelectContent></Select></div>
          {selected && <div className="grid gap-1 text-xs leading-5">
            <p className="break-words">{selected.channelGroup.name} · 生效价 = 基价 × 全站 {multiplier} × 分组 {selected.channelGroup.multiplier}</p>
            {sharedGroups > 1 && <p className="text-amber-800 dark:text-amber-300">此基价由 {sharedGroups} 个分组共用。保存或停用会同时影响这些分组。</p>}
          </div>}
          <PriceRateFields draft={draft} disabled={saving} onChange={field} />
          {draft.mode === "tokens" ? <div className="grid gap-3 border-t pt-4">
            <p className="text-xs leading-5 text-muted-foreground">普通输入 = 总输入 − 缓存命中。三项分别计费后相加，不按字符估算，也不对 Token 数向上取整。输出包含模型报告的推理 Token。</p>
            <details><summary className="cursor-pointer text-sm font-medium">缓存写入价格（可选）</summary><div className="mt-3 grid gap-2"><RateInput unit="1m_cache_write_tokens" value={draft.values["1m_cache_write_tokens"] ?? ""} disabled={saving} onChange={field} optional /><p className="text-xs text-muted-foreground">仅为返回缓存写入用量的渠道填写。留空时按普通输入价格计费，填写后从普通输入中扣除。</p></div></details>
            <details><summary className="cursor-pointer text-sm font-medium">费用试算</summary><div className="mt-3 grid gap-3 sm:grid-cols-3">{([['input', '总输入 Token'], ['cached', '其中缓存命中'], ['output', '输出 Token']] as const).map(([key, label]) => <div className="grid gap-2" key={key}><Label htmlFor={`sample-${key}`}>{label}</Label><Input id={`sample-${key}`} min="0" step="1" type="number" value={sample[key]} onChange={event => setSample(current => ({ ...current, [key]: event.target.value }))} /></div>)}</div><Button className="mt-3" variant="outline" disabled={previewLoading} onClick={() => void calculatePreview()}>{previewLoading ? "试算中…" : "计算费用"}</Button><p className="mt-3 text-sm" aria-live="polite">{previewError || (preview !== null ? `预计费用 ¥${formatAmount(preview)}（试算不含缓存写入）` : "试算使用已保存的全站和分组倍率。")}</p></details>
          </div> : <p className="text-xs text-muted-foreground">{draft.mode === "request" ? "每次完成的模型请求收取一次固定费用，不叠加 Token 或字符费用。" : "按实际返回的图片数量或测得的媒体时长结算。字符计价使用真实输入字符数，不按整百万进位。"}</p>}

        </div>
        {error && <div className="flex shrink-0 flex-wrap items-center gap-2">
          <p className="text-sm text-destructive" role="alert">{error}</p>
          {error.includes("冲突") && <Button variant="outline" disabled={saving} onClick={async () => {
            setSaving(true);
            try { await reloadPrices(); setError("已刷新价格，当前草稿保留。关闭并重新打开编辑器可载入最新版本。"); }
            catch (failure) { setError(failure instanceof Error ? failure.message : "刷新失败"); }
            finally { setSaving(false); }
          }}>刷新当前价格以比较</Button>}
        </div>}
        <DialogFooter className="flex-row flex-wrap items-center justify-end gap-1 bg-transparent px-0 pt-3 pb-0">
          {!creatingSpec && selected && !selected.disabled && !!selected.prices.length &&
            <Button disabled={saving} className="mr-auto text-destructive" variant="ghost" onClick={() => setConfirm("disable")}><Trash2 />停用价格</Button>}
          <Button disabled={saving} variant="outline" onClick={() => dirty ? setConfirm("discard") : setOpen(false)}>取消</Button>
          <Button disabled={saving || !selected || (!dirty && !creatingSpec && !!selected?.prices[0]?.preset)} onClick={() => void save()}>
            {saving ? <LoaderCircle className="animate-spin" /> : <Save />}{!creatingSpec && selected?.disabled ? "保存并启用" : "保存方案"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    <AlertDialog open={confirm !== null} onOpenChange={value => !saving && !value && setConfirm(null)}><AlertDialogContent><AlertDialogHeader><AlertDialogTitle>{confirm === "discard" ? "放弃未保存的价格？" : "停用此规格的价格？"}</AlertDialogTitle><AlertDialogDescription>{confirm === "discard" ? "继续编辑可保留当前填写内容。" : "匹配此规格的新请求将被阻止。手动配置的其他规格和已提交任务保持不变。"}</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel disabled={saving}>{confirm === "discard" ? "继续编辑" : "取消"}</AlertDialogCancel><AlertDialogAction disabled={saving} variant="destructive" onClick={() => confirm === "discard" ? (setOpen(false), setConfirm(null)) : void disable()}>{saving ? "正在停用…" : confirm === "discard" ? "放弃修改" : "确认停用"}</AlertDialogAction></AlertDialogFooter></AlertDialogContent></AlertDialog>
  </div>;
}

export function PriceRateFields({ draft, disabled, onChange }: { draft: PriceDraft; disabled: boolean; onChange: (unit: string, value: string) => void }) {
  return <div className={draft.mode === "tokens" ? "grid gap-4 sm:grid-cols-3" : "grid gap-4"}>{(draft.mode === "tokens" ? ["1m_input_tokens", "1m_output_tokens", "1m_cached_input_tokens"] : [draft.mode]).map(unit => <RateInput disabled={disabled} key={unit} unit={unit} value={draft.values[unit] ?? ""} onChange={onChange} />)}</div>;
}
function RateInput({ unit, value, disabled, optional, onChange }: { unit: string; value: string; disabled: boolean; optional?: boolean; onChange: (unit: string, value: string) => void }) {
  const label = ({ "1m_input_tokens": "输入（未缓存）", "1m_output_tokens": "输出", "1m_cached_input_tokens": "缓存读取", "1m_cache_write_tokens": "缓存写入" } as Record<string, string>)[unit] ?? "单价";
  return <div className="grid gap-2"><Label htmlFor={`rate-${unit}`}>{label}{optional ? "（可选）" : ""}</Label><div className="relative"><span className="pointer-events-none absolute left-3 top-2 text-muted-foreground">¥</span><Input id={`rate-${unit}`} className="pl-7 tabular-nums" disabled={disabled} type="number" inputMode="decimal" min="0" step="0.000001" placeholder={optional ? "留空使用输入价" : "填写价格，免费填 0"} value={value} onChange={event => onChange(unit, event.target.value)} /></div><p className="text-xs text-muted-foreground">CNY / {unit.includes("tokens") ? "百万 Token" : priceUnitLabels[unit] ?? unit}</p></div>;
}
async function readJson(response: Response) {
  const body = await response.json();
  if (!response.ok) throw new Error(body.message ?? "请求失败，请重试");
  return body;
}
