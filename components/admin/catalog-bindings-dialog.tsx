"use client";

import { useEffect, useState } from "react";
import { ArrowLeft, Link2, LoaderCircle, RefreshCw, Unlink } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { supportsBinding, type BindingPreview, type BindingSelection } from "@/lib/model-catalog/binding-contract";
import { BindingPicker, ImportSource, ImportTarget, type BindingDirectory } from "./catalog-binding-picker";
import { BindingPriceReview } from "./binding-price-review";
import { modelAdminApi, requestError } from "./model-admin-api";

export const bindingsPath = "/api/admin/model-bindings";

type Props = {
  catalogId?: string; bindingId?: string; initial?: BindingDirectory;
  onClose: () => void; onChanged: () => void;
};
type Review = { selection: BindingSelection; preview: BindingPreview };

export function CatalogBindingsDialog({ catalogId, bindingId, initial, onClose, onChanged }: Props) {
  const [data, setData] = useState(initial);
  const [loadError, setLoadError] = useState("");
  const [retry, setRetry] = useState(0);
  const [source, setSource] = useState<string>();
  const [targetId, setTargetId] = useState("");
  const [draft, setDraft] = useState({ key: "", name: "" });
  const [ids, setIds] = useState<string[]>([]);
  const [review, setReview] = useState<Review>();
  const [copyFrom, setCopyFrom] = useState<string | null>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (data) return;
    const controller = new AbortController();
    void modelAdminApi<BindingDirectory>(bindingsPath, { signal: controller.signal })
      .then(next => { if (!controller.signal.aborted) setData(next); })
      .catch(e => { if (!controller.signal.aborted) setLoadError(requestError(e)); });
    return () => controller.abort();
  }, [data, retry]);

  const fixed = bindingId ? data?.choices.find(item => item.id === bindingId) : undefined;
  const existingId = catalogId || fixed?.catalogModelId;
  const match = data?.models.find(item => item.key === fixed?.upstream);
  const target = data?.models.find(item => item.id === (existingId || targetId || match?.id));
  const missing = data && ((existingId && !target) || (bindingId && !fixed));
  const importList = !source && !catalogId && !bindingId;
  const showTarget = !existingId && !importList;
  const selectedId = target?.id ?? "create";
  const fields = !targetId && fixed ? { key: fixed.upstream, name: fixed.upstream } : draft;
  const selected = bindingId && !targetId ? [bindingId] : ids;
  const unbind = review?.selection.action === "unbind";
  const canPreview = !!data && selected.length > 0 && (target
    ? target.enabled && data.choices.filter(row => selected.includes(row.id)).every(row => supportsBinding(target, row))
    : !!fields.name.trim() && !!fields.key.trim() && !data.models.some(item => item.key === fields.key.trim()));

  function start(upstream: string) {
    const choices = data?.choices.filter(item => item.selected && !item.catalogModelId && item.upstream === upstream) ?? [];
    setSource(upstream);
    setDraft({ key: upstream, name: upstream });
    setTargetId(data?.models.find(model => model.key === upstream)?.id ?? "create");
    setIds(choices.length === 1 ? [choices[0].id] : []);
    setError("");
  }
  function back() {
    setError("");
    if (review) setReview(undefined);
    else if (source) setSource(undefined);
    else onClose();
  }
  async function prepare(id?: string) {
    const selection: BindingSelection = review?.selection ?? {
      action: id ? "unbind" : "bind", bindingIds: id ? [id] : selected,
      ...(target ? { catalogModelId: target.id } : { create: fields }),
    };
    setBusy(true);
    if (!review) setError("");
    try {
      const preview = await modelAdminApi<BindingPreview>(bindingsPath, { method: "POST", body: selection });
      setCopyFrom(preview.channels.some(item => item.canCopy) ? undefined : null);
      setError("");
      setReview({ selection, preview });
    } catch (e) {
      setReview(undefined);
      setError(requestError(e));
    }
    finally { setBusy(false); }
  }
  async function submit() {
    if (!review || copyFrom === undefined || busy || error) return;
    setBusy(true);
    setError("");
    try {
      const result = await modelAdminApi<{ count: number; copied: boolean }>(bindingsPath, {
        method: "PUT", body: { ...review.selection, revision: review.preview.revision, copyFrom },
      });
      toast.success(unbind ? "已解绑，恢复渠道定价" :
        (review.selection.create ? "已导入并绑定" : "已绑定") + ` ${result.count} 项` + (result.copied ? "，已沿用渠道基价" : ""));
      onChanged();
    } catch (e) { setError(requestError(e)); }
    finally { setBusy(false); }
  }
  function reload() {
    setError("");
    setLoadError("");
    setSource(undefined);
    setTargetId("");
    setIds([]);
    setReview(undefined);
    setData(undefined);
    setRetry(value => value + 1);
  }
  const managing = existingId && data?.choices.some(row => row.catalogModelId === existingId);
  const heading = review ? unbind ? "核对解绑价格" : "核对绑定价格" : importList ? "从渠道导入" : managing ? "管理绑定" : "绑定渠道";
  return <Dialog open onOpenChange={open => { if (!open && !busy) onClose(); }}>
    <DialogContent className="grid max-h-[92dvh] min-w-0 grid-cols-[minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden sm:max-w-xl" showCloseButton={!busy}>
      <DialogHeader className="min-w-0 pr-6 text-left">
        <DialogTitle>{heading}</DialogTitle>
        <DialogDescription className={review || importList ? "sr-only" : "truncate"}>
          {review ? "对比渠道和目录的基价后再提交。" : importList ? "从已选上游模型中选择。" :
            existingId && target ? target.name + (target.key !== target.name ? " · " + target.key : "") : source ?? fixed?.upstream ?? "选择目录模型"}
        </DialogDescription>
      </DialogHeader>
      <div key={review?.preview.revision ?? (importList ? "import" : "pick")} className="-mx-1 min-h-0 min-w-0 overflow-y-auto overscroll-contain px-1 py-0.5">
        {loadError || missing ? <p role="alert" className="text-destructive">{loadError || "该模型已变化，请刷新列表。"}</p> :
          !data ? <p role="status" className="py-6 text-muted-foreground">正在读取渠道模型…</p> :
          review ? <BindingPriceReview preview={review.preview} unbind={unbind} copyFrom={copyFrom} onCopyFrom={setCopyFrom} busy={busy || !!error} /> :
          importList ? <ImportSource directory={data} onPick={start} /> :
          <fieldset disabled={busy} className="grid min-w-0 gap-4">
            {showTarget && <ImportTarget models={data.models} currentId={selectedId} draft={fields} onEdit={value => {
              if (!targetId) { setTargetId("create"); setIds(selected); }
              setDraft(value);
              setError("");
            }} onChange={value => {
              setTargetId(value); setDraft(fields); setError("");
              const next = data.models.find(item => item.id === value);
              setIds(selected.filter(id => data.choices.some(row => row.id === id && (!next || supportsBinding(next, row)))));
            }} />}
            <BindingPicker directory={data} target={target} source={source} bindingId={bindingId} ids={selected}
              onIds={value => { if (!targetId && fixed) { setDraft(fields); setTargetId(selectedId); } setIds(value); setError(""); }}
              onUnbind={id => void prepare(id)} />
          </fieldset>}
      </div>
      <div className="grid min-w-0 gap-2">
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <DialogFooter className="flex-row flex-wrap items-center justify-end gap-2">
          <Button variant="outline" onClick={back} disabled={busy}>{review || source ? <><ArrowLeft />上一步</> : "取消"}</Button>
          {review && error ? <Button onClick={() => void prepare()} disabled={busy}>
            {busy ? <LoaderCircle className="animate-spin" /> : <RefreshCw />}重新核价
          </Button> : error || loadError || missing ? <Button variant="outline" onClick={reload} disabled={busy}><RefreshCw />重新读取</Button> :
          review ? <Button variant={unbind ? "destructive" : "default"} disabled={busy || copyFrom === undefined} onClick={() => void submit()}>
            {busy ? <LoaderCircle className="animate-spin" /> : unbind ? <Unlink /> : <Link2 />}
            {unbind ? "确认解绑" : review.selection.create ? "导入并绑定" : "确认绑定"}
          </Button> : !importList && !fixed?.catalogModelId && !loadError && !missing && <Button disabled={!canPreview || busy} onClick={() => void prepare()}>
            {busy && <LoaderCircle className="animate-spin" />}核对价格{selected.length ? " · " + selected.length : ""}
          </Button>}
        </DialogFooter>
      </div>
    </DialogContent>
  </Dialog>;
}
