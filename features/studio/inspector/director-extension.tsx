"use client";

import { formatAmount } from "@/lib/billing/display";
import { useEffect, useRef, useState } from "react";
import { LoaderCircle, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import {
  extensionDefaults, extensionProposal, type ExtensionAction, type ExtensionDraft,
  type ExtensionParameters, type ExtensionProposal, type ExtensionQuote, type ExtensionResponse, type ExtensionState,
} from "@/lib/production/story-extension-contract";
import { getStudioModelLabel } from "../components/model-select";
import { invalidateStudioCache } from "../request-cache";
import type { DirectorToolProps } from "./director-tool-props";

export function DirectorExtension({ snapshot, model, models, instruction = "", beforeSend, onRefresh, locale, onTasks }: DirectorToolProps) {
  const en = locale === "en";
  const t = (zh: string, english: string) => en ? english : zh;
  const url = "/api/projects/" + encodeURIComponent(snapshot.project.id) + "/director-extension";
  const [state, setState] = useState<ExtensionState | null>();
  const [target, setTarget] = useState("");
  const [mode, setMode] = useState<ExtensionParameters["mode"]>("continue");
  const [count, setCount] = useState("5");
  const [direction, setDirection] = useState(instruction.slice(0, 4000));
  const [modelId, setModelId] = useState(model?.id);
  const chosen = models.find(item => item.id === modelId) ?? model;
  const [draft, setDraft] = useState<ExtensionDraft>();
  const [take, setTake] = useState(1);
  const [undo, setUndo] = useState(false);
  const [quote, setQuote] = useState<(ExtensionQuote & { requestId: string; params: ExtensionParameters })>();
  const [busy, setBusy] = useState<ExtensionAction["action"] | "load" | null>("load");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const sending = useRef(false);
  const planned = state?.planned ?? 0;
  const end = planned + Number(count);
  const valid = Number.isSafeInteger(Number(target)) && Number(target) >= end && Number(target) <= 2147483647 &&
    Number.isInteger(Number(count)) && Number(count) >= 1 && Number(count) <= 10;
  const dirty = draft && JSON.stringify(draft.proposal) !== JSON.stringify(state?.drafts.find(d => d.id === draft.id)?.proposal);

  function selectDraft(value?: ExtensionDraft) {
    let saved: ExtensionProposal | undefined;
    if (value && !value.stale) {
      try {
        const raw = sessionStorage.getItem("studio:extension:" + value.revision);
        if (raw) saved = extensionProposal.safeParse(JSON.parse(raw)).data;
      } catch { /* The latest server version remains available. */ }
    }
    setDraft(value && saved ? { ...value, proposal: saved } : value);
    setTake(value?.proposal.episodeOutlines.length ?? 1);
    setUndo(false);
    setQuote(undefined);
  }

  useEffect(() => {
    if (!draft) return;
    const key = "studio:extension:" + draft.revision;
    try {
      if (dirty) sessionStorage.setItem(key, JSON.stringify(draft.proposal));
      else sessionStorage.removeItem(key);
    } catch { /* Browser session storage is optional. */ }
  }, [draft, dirty]);

  useEffect(() => {
    const controller = new AbortController();
    void requestExtension(url, undefined, controller.signal).then(({ state: initial }) => {
      if (controller.signal.aborted) return;
      setState(initial);
      if (initial) {
        const defaults = extensionDefaults(instruction, initial.planned, initial.target);
        setTarget(String(defaults.target));
        setMode(defaults.mode);
        setCount(String(defaults.count));
        if (!instruction && initial.drafts[0]) selectDraft(initial.drafts[0]);
      }
    }).catch(err => { if (!controller.signal.aborted) setError(err.message); })
      .finally(() => { if (!controller.signal.aborted) setBusy(null); });
    return () => controller.abort();
  }, [url, instruction]);

  async function run(action?: ExtensionAction) {
    if (sending.current || busy) return;
    sending.current = true;
    setBusy(action?.action ?? "load");
    setError("");
    setNotice("");
    try {
      if (action && beforeSend && !await beforeSend()) return;
      const result = await requestExtension(url, action);
      if (action?.action === "quote" && result.quote) {
        setQuote({ ...result.quote, requestId: crypto.randomUUID(), params: action });
        return;
      }
      const next = result.state;
      if (draft && (action?.action === "append" || action?.action === "save")) {
        try { sessionStorage.removeItem("studio:extension:" + draft.revision); } catch { /* Session-only draft. */ }
      }
      setState(next);
      const selected = next?.drafts.find(item => item.id === result.draftId);
      selectDraft(selected ?? (!action ? next?.drafts[0] : undefined));
      if (next) {
        const defaults = extensionDefaults(action ? "" : instruction, next.planned, next.target);
        setTarget(String(defaults.target));
        setCount(String(defaults.count));
      }
      if (action?.action === "save") setNotice(t("已保存候选，正式大纲未变。", "Draft saved. The adopted outline is unchanged."));
      if (action?.action === "append" || action?.action === "undo") {
        setNotice(action.action === "append"
          ? t(`已追加第 ${planned + 1}–${planned + action.count} 集大纲，正文待写。`, `Added outlines ${planned + 1}–${planned + action.count}. Scripts pending.`)
          : t("已恢复上一版，撤回的大纲保留为候选。", "Previous version restored. Outlines kept as a draft."));
        invalidateStudioCache(url, true);
        await onRefresh();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t("请求失败", "Request failed"));
    } finally {
      sending.current = false;
      setBusy(null);
    }
  }

  const refresh = <Button size="icon-sm" variant="ghost" type="button" disabled={!!busy || dirty}
    aria-label={t("刷新候选", "Refresh drafts")} onClick={() => run()}><RefreshCw /></Button>;
  if (!state) return <div className="space-y-2 text-xs leading-5">
    {busy ? <p role="status">{t("正在读取已采用的策划…", "Loading adopted plan…")}</p>
      : error ? <p role="alert" className="text-destructive">{error}</p>
      : <><p>{t("还没有已采用的原创策划包。先在任务中采用策划包，再从末集追加。", "Adopt your original story package in Tasks before appending episodes.")}</p>
        <Button size="sm" variant="outline" onClick={() => onTasks()}>{t("查看任务", "View tasks")}</Button></>}
    {refresh}
  </div>;

  const start = planned + 1;
  const edit = draft && { baseId: state.baseId, draftId: draft.id, revision: draft.revision, proposal: draft.proposal };
  const invalid = !!draft && !extensionProposal.safeParse(draft.proposal).success;
  const form = <div className="space-y-3" onChange={() => setQuote(undefined)}>
    <div className="grid grid-cols-2 gap-2">
      <label className="space-y-1"><span>{t("目标总集数", "Series target")}</span>
        <Input className="h-8" type="number" min={start} value={target} onChange={e => setTarget(e.target.value)} /></label>
      <label className="space-y-1"><span>{t("本批集数", "This batch")}</span>
        <Input className="h-8" type="number" min={1} max={Math.min(10, Number(target) - planned)} value={count} onChange={e => setCount(e.target.value)} /></label>
    </div>
    {valid ? <div className="space-y-1" aria-live="polite">
      <div className="flex h-1.5 gap-px overflow-hidden rounded-full bg-muted" aria-hidden="true">
        <span style={{ width: planned / Number(target) * 100 + "%" }} className="bg-muted-foreground" />
        <span style={{ width: Number(count) / Number(target) * 100 + "%" }} className="min-w-1 bg-primary" />
      </div>
      <div className="flex flex-wrap justify-between gap-x-2 text-muted-foreground">
        <span>{t("保留", "Keep")} 1–{planned}</span><span className="text-primary">{t("试排", "Preview")} {start}–{end}</span>
        <span>{t("待排", "Remaining")} {Number(target) - end}</span>
      </div>
    </div> : <p className="text-destructive">{t("每次可排 1–10 集，不能超过目标总集数。", "Choose 1–10 episodes within the target.")}</p>}
    <NativeSelect aria-label={t("续排方式", "Continuation mode")} size="sm" value={mode}
      onChange={e => { setMode(e.target.value as typeof mode); setQuote(undefined); }}>
      <NativeSelectOption value="continue">{t("顺接前情", "Continue")}</NativeSelectOption>
      <NativeSelectOption value="season">{t("开启续季", "New season")}</NativeSelectOption>
      <NativeSelectOption value="extra">{t("番外", "Side story")}</NativeSelectOption>
    </NativeSelect>
    <Textarea aria-label={t("创作方向", "Direction")} value={direction} maxLength={4000} rows={3}
      placeholder={t("希望延续的伏笔、人物或新冲突", "Unresolved clues, characters or a new conflict")} onChange={e => setDirection(e.target.value)} />
    <NativeSelect aria-label={t("策划模型", "Planning model")} size="sm" value={chosen?.id ?? ""} disabled={!models.length}
      onChange={e => { setModelId(e.target.value); setQuote(undefined); }}>
      {models.map(m => <NativeSelectOption key={m.id} value={m.id}>{getStudioModelLabel(m)}</NativeSelectOption>)}
    </NativeSelect>
    {!chosen && <p>{t("请先配置可用的文本模型。", "Configure a text model first.")}</p>}
    {quote ? <div className="space-y-1 rounded-md bg-muted/50 p-2">
      <p>{quote.model} · {t("预估", "Estimate")} ¥{formatAmount(quote.amount)}</p>
      {quote.fallback && <p>{t("备用", "Fallback")} {quote.fallback} · ¥{formatAmount(quote.fallbackAmount)}</p>}
      <p className="text-muted-foreground">{t("按单次请求估算，纠错或备用调用单独计量。只生成候选大纲。", "Per request. Corrections or fallback may cost extra. Draft only.")}</p>
      <div className="flex flex-wrap justify-end gap-1">
        <Button type="button" size="sm" variant="ghost" onClick={() => setQuote(undefined)}>{t("取消", "Cancel")}</Button>
        <Button type="button" size="sm" disabled={quote.params.channelId !== chosen?.channelId || quote.params.model !== chosen?.modelId}
          onClick={() => run({ ...quote.params, action: "generate", quote: quote.key, requestId: quote.requestId })}>{t("确认生成候选", "Generate draft")}</Button>
      </div>
    </div> : <Button type="button" className="w-full" size="sm" disabled={!chosen || !valid} onClick={() => chosen && run({
      action: "quote", baseId: state.baseId, target: Number(target), count: Number(count), mode, direction,
      channelId: chosen.channelId, model: chosen.modelId, locale: en ? "en" : "zh",
    })}>{t("核对范围与费用", "Review scope and cost")}</Button>}
  </div>;

  return <div className="min-w-0 space-y-3 text-xs leading-5 break-anywhere">
    <div className="flex items-center justify-between gap-2">
      <strong className="min-w-0 font-medium">{state.title} · v{state.version}</strong>{refresh}
    </div>
    <p className="text-muted-foreground">{t(`已采用 ${planned} 集大纲 · 已有正文 ${state.written} 集`, `${planned} adopted outlines · ${state.written} scripts`)}</p>
    <details><summary className="cursor-pointer">{t(`第 ${planned} 集结尾与版本记录`, `Episode ${planned} ending and history`)}</summary>
      <p className="my-1">{state.latest}</p>
      {state.history.map(entry => <p key={entry.id} className="text-muted-foreground">
        v{entry.version} · {entry.count} {t("集", "episodes")} · {entry.id === state.baseId ? t("生效中", "Active") : t("历史版", "Past")}
      </p>)}
    </details>
    {state.pending && <p role="status">{t("有未结束的候选请求，请先刷新核对，避免重复付费。", "A draft request is pending. Refresh before submitting another request.")}</p>}
    {notice && <p role="status" className="text-primary">{notice}</p>}
    <fieldset className="min-w-0 space-y-3 disabled:opacity-70" disabled={!!busy}>
      {state.drafts.length > 0 && <NativeSelect size="sm" aria-label={t("续排候选", "Draft selection")} disabled={dirty}
        value={draft?.id ?? "new"} onChange={e => selectDraft(state.drafts.find(item => item.id === e.target.value))}>
        <NativeSelectOption value="new">{t("新建候选", "New draft")}</NativeSelectOption>
        {state.drafts.map((d, index) => <NativeSelectOption key={d.id} value={d.id}>
          {t("候选", "Draft")} {state.drafts.length - index} · {start}–{planned + d.proposal.episodeOutlines.length} · {d.proposal.episodeOutlines[0].title}
        </NativeSelectOption>)}
      </NativeSelect>}
      {draft && edit ? <>
        <p className="text-muted-foreground">{draft.model} · {t("目标", "Target")} {draft.target} {t("集", "episodes")}</p>
        <div><b>{t("前情核对", "Continuity")}</b><p>{draft.proposal.continuity}</p></div>
        <label className="block">{t("后续走向", "Story arc")}
          <Textarea value={draft.proposal.arc} rows={3} maxLength={2000}
            onChange={e => setDraft({ ...draft, proposal: { ...draft.proposal, arc: e.target.value } })} /></label>
        <EpisodeDrafts proposal={draft.proposal} en={en} onChange={proposal => setDraft({ ...draft, proposal })} />
        {draft.stale && <p role="alert">{t("正文或剧集已更新，请新建候选。", "The source changed. Start a new draft.")}</p>}
        {invalid && <p role="alert">{t("请填写所有大纲字段。", "Complete all outline fields.")}</p>}
        {dirty && <div className="flex flex-wrap justify-end gap-1">
          <Button size="sm" variant="ghost" onClick={() => setDraft(state.drafts.find(d => d.id === draft.id))}>{t("还原修改", "Reset edits")}</Button>
          <Button size="sm" variant="outline" disabled={invalid || draft.stale} onClick={() => run({ ...edit, action: "save" })}>{t("保存候选", "Save draft")}</Button>
        </div>}
        <NativeSelect size="sm" aria-label={t("采用范围", "Append range")} value={String(take)} onChange={e => setTake(Number(e.target.value))}>
          {draft.proposal.episodeOutlines.map((ep, i) => <NativeSelectOption key={ep.episodeNumber} value={String(i + 1)}>
            {t(`采用第 ${start}–${ep.episodeNumber} 集`, `Append episodes ${start}–${ep.episodeNumber}`)}
          </NativeSelectOption>)}
        </NativeSelect>
        <p className="text-muted-foreground">{t(`保留前 ${planned} 集，只新增大纲及空白剧集。剩余集保留为候选。`, `Keep episodes 1–${planned}. Append outlines and empty episodes only. Unselected episodes remain in draft.`)}</p>
        <Button size="sm" className="w-full" disabled={invalid || draft.stale} onClick={() => run({ action: "append", ...edit, count: take })}>
          {t(`确认追加 ${take} 集`, `Confirm ${take} episodes`)}</Button>
      </> : form}
      {state.undo && !dirty && !quote && <div className="border-t pt-2">
        {undo ? <>
          <p>{t(`将移除第 ${state.undo.start}–${planned} 集的空白剧集并恢复前版。已有制作记录时不会移除。`,
            `Remove empty episodes ${state.undo.start}–${planned} and restore the previous version. Any work blocks removal.`)}</p>
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={() => setUndo(false)}>{t("取消", "Cancel")}</Button>
            <Button variant="destructive" size="sm" onClick={() => run({ baseId: state.baseId, action: "undo" })}>{t("确认撤回", "Confirm undo")}</Button>
          </div>
        </> : <Button size="sm" variant="ghost" onClick={() => setUndo(true)}>{t("撤回上次追加", "Undo last append")}</Button>}
      </div>}
    </fieldset>
    {busy && <p role="status" className="flex items-center gap-1"><LoaderCircle className="size-4 animate-spin" />
      {busy === "generate" ? t("正在生成候选，完成后可刷新查看。", "Generating. Refresh to check for the draft.") : t("正在处理…", "Working…")}</p>}
    {error && <p role="alert" className="text-destructive">{error}</p>}
  </div>;
}

function EpisodeDrafts({ proposal, en, onChange }: {
  proposal: ExtensionProposal; en: boolean; onChange: (next: ExtensionProposal) => void;
}) {
  const fields = [
    ["title", "集名", "Title"], ["summary", "本集大纲", "Outline"], ["endingHook", "结尾钩子", "Hook"],
    ["plantedClue", "伏笔", "Clue"], ["payoff", "兑现", "Payoff"], ["questionRaised", "新疑问", "Question"],
    ["promisedPayoff", "后续承诺", "Promised payoff"],
  ] as const;
  return <div className="divide-y">{proposal.episodeOutlines.map(ep =>
    <details key={ep.episodeNumber} className="py-2">
      <summary className="cursor-pointer"><span className="mr-2 font-medium text-primary">{ep.episodeNumber}</span>
        {ep.title}<span className="mt-1 block text-muted-foreground">{ep.summary}</span></summary>
      {fields.map(([field, zh, english]) => <label key={field} className="mt-2 block">
        {en ? english : zh}
        <Textarea value={ep[field]} maxLength={field === "title" ? 160 : 2000} rows={field === "summary" ? 4 : 2}
          onChange={e => onChange({ ...proposal, episodeOutlines: proposal.episodeOutlines.map(row =>
            row === ep ? { ...row, [field]: e.target.value } : row) })} />
      </label>)}
    </details>)}</div>;
}

async function requestExtension(url: string, action?: ExtensionAction, signal?: AbortSignal) {
  const response = await fetch(url, {
    method: action ? "POST" : "GET", cache: "no-store", signal,
    headers: { "Content-Type": "application/json" }, body: action ? JSON.stringify(action) : undefined,
  });
  const result = await response.json() as ExtensionResponse & { message?: string };
  if (!response.ok) throw new Error(result.message ?? "Request failed");
  return result;
}
