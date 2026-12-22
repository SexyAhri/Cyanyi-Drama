"use client";

import { formatAmount } from "@/lib/billing/display";
import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, RefreshCw, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import {
  categories, type ContinuityAction, type ContinuityEstimate, type ContinuityIssue, type ContinuityOverview,
  requestedReviewRange, type MemoryCategory, type ScriptLine,
} from "@/lib/studio/director-continuity-contract";
import { invalidateStudioCache } from "../request-cache";
import type { DirectorToolProps } from "./director-tool-props";

const categoryLabels = {
  characters: ["人物状态", "Characters"], relationships: ["人物关系", "Relationships"],
  timeline: ["时间线", "Timeline"], props: ["道具", "Props"], clues: ["伏笔", "Clues"],
  visuals: ["视觉设定", "Visuals"], preferences: ["创作偏好", "Preferences"],
};
const origins = {
  script: ["生产稿", "Script"], plan: ["采用策划", "Plan"], config: ["项目设置", "Settings"], asset: ["资产", "Asset"],
};

type LocatorProps = { data: ContinuityOverview; url: string; en: boolean; locate: (episode: number) => void };

function ScriptLocator({ data, url, en, locate, episode, line, label }: LocatorProps & {
  episode: number; line: number; label: string;
}) {
  const [lines, setLines] = useState<ScriptLine[]>();
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  async function toggle() {
    if (lines) return setLines(undefined);
    setPending(true);
    setError("");
    try {
      const response = await request<{ lines: ScriptLine[] }>(url, { action: "locate", episode, line, revision: data.revision });
      setLines(response.lines);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : en ? "Unable to read script." : "无法读取正文。");
    } finally { setPending(false); }
  }
  return <div className="min-w-0">
    <Button size="xs" className="h-auto px-0" variant="link" aria-expanded={Boolean(lines)} disabled={pending} onClick={toggle}>
      {label} · {pending ? "…" : lines ? en ? "Hide" : "收起" : en ? "Read" : "看原文"}
    </Button>
    {error && <p role="alert" className="text-destructive">{error}</p>}
    {lines && <div className="space-y-1 rounded-md bg-muted/40 p-2">
      {lines.map(row => <div key={row.line} className="grid grid-cols-[2.25rem_minmax(0,1fr)] gap-1">
        <span className="text-muted-foreground tabular-nums">{row.line}</span>
        {row.line === line ? <mark className="whitespace-pre-wrap rounded-sm bg-primary/15 text-foreground">{row.content}</mark>
          : <span className="whitespace-pre-wrap text-muted-foreground">{row.content}</span>}
      </div>)}
      <Button variant="outline" size="xs" onClick={() => locate(episode)}>
        {en ? "Open script" : "打开本集剧本"}<ArrowUpRight />
      </Button>
    </div>}
  </div>;
}

function MemoryBrowser({ data, url, en, locate, instruction = "" }: LocatorProps & { instruction?: string }) {
  const initial = categories.find(key => categoryLabels[key].some(label => instruction.toLowerCase().includes(label.toLowerCase())))
    ?? (/角色关系|人物关系/.test(instruction) ? "relationships" : undefined);
  const [category, setCategory] = useState<MemoryCategory | "all">(initial ?? "all");
  const [query, setQuery] = useState("");
  const [count, setCount] = useState(8);
  const entries = data.memory.filter(item => (category === "all" || item.category === category)
    && (!query.trim() || item.text.toLowerCase().includes(query.trim().toLowerCase())));
  const lang = en ? 1 : 0;
  return <details className="border-b pb-2" open={initial ? true : undefined}>
    <summary className="cursor-pointer font-medium">{en ? "Series memory" : "跨集记忆"} · {data.memory.length}</summary>
    <div className="mt-2 grid grid-cols-[7.25rem_minmax(0,1fr)] gap-2">
      <NativeSelect size="sm" aria-label={en ? "Category" : "记忆类别"} value={category}
        onChange={e => { setCategory(e.target.value as MemoryCategory | "all"); setCount(8); }}>
        <NativeSelectOption value="all">{en ? "All" : "全部类别"}</NativeSelectOption>
        {categories.map(key => <NativeSelectOption key={key} value={key}>{categoryLabels[key][lang]}</NativeSelectOption>)}
      </NativeSelect>
      <Input value={query} onChange={e => { setQuery(e.target.value); setCount(8); }} className="h-8 text-xs"
        aria-label={en ? "Search evidence" : "搜索记忆"} placeholder={en ? "Search" : "搜人名、道具或线索"} />
    </div>
    {!entries.length && <p className="py-2 text-muted-foreground">{en ? "No matching records." : "没有匹配的记录。"}</p>}
    <ul className="divide-y">{entries.slice(0, count).map((item, i) => <li key={i} className="space-y-1 py-2">
      <div className="flex flex-wrap items-center gap-1.5 text-muted-foreground">
        <span>{categoryLabels[item.category][lang]} · {origins[item.origin][lang]}{item.version ? " v" + item.version : ""}</span>
        {item.episode && !item.line && <Button variant="link" size="xs" className="h-auto px-0" onClick={() => locate(item.episode!)}>
          {en ? "Ep. " + item.episode : "第 " + item.episode + " 集"}
          <ArrowUpRight />
        </Button>}
      </div>
      <div>{item.text}</div>
      {item.episode && item.line && <ScriptLocator key={item.episode + "-" + item.line} {...{ data, url, en, locate }}
        episode={item.episode} line={item.line}
        label={en ? "Ep. " + item.episode + " · L" + item.line : "第 " + item.episode + " 集 · 第 " + item.line + " 行"} />}
    </li>)}</ul>
    {entries.length > count && <Button size="xs" variant="outline" onClick={() => setCount(count + 12)}>
      {en ? "More records" : "查看更多"} · {entries.length - count}
    </Button>}
  </details>;
}

async function request<T>(url: string, action?: ContinuityAction, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, { signal, cache: "no-store", ...(action && {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(action),
  }) });
  const result = await response.json();
  if (!response.ok) throw new Error(result.message || String(response.status));
  return result;
}

export function DirectorContinuity({ snapshot, locale, instruction, model, beforeSend, onLocate, onRefresh }: DirectorToolProps) {
  const en = locale === "en";
  const url = "/api/projects/" + encodeURIComponent(snapshot.project.id) + "/director-continuity";
  const [data, setData] = useState<ContinuityOverview>();
  const [range, setRange] = useState<[number, number]>(() => requestedReviewRange(instruction ?? "") ?? [1, Number.MAX_SAFE_INTEGER]);
  const [focus, setFocus] = useState(instruction ?? "");
  const [estimate, setEstimate] = useState<ContinuityEstimate>();
  const [issues, setIssues] = useState<ContinuityIssue[]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [undo, setUndo] = useState<number>();
  const [retry, setRetry] = useState(0);
  const submitting = useRef(false);
  const label = (n: number) => en ? "Ep. " + n : "第 " + n + " 集";

  useEffect(() => {
    const controller = new AbortController();
    void request<ContinuityOverview>(url, undefined, controller.signal).then(result => {
      if (!controller.signal.aborted) {
        setData(result);
        setError("");
      }
    }).catch(reason => {
      if (!controller.signal.aborted) setError(reason.message);
    });
    return () => controller.abort();
  }, [url, retry]);

  if (!data) return error ? <div className="space-y-2"><p role="alert">{error}</p>
    <Button variant="outline" size="xs" onClick={() => setRetry(r => r + 1)}>{en ? "Retry" : "重试"}</Button></div>
    : <p role="status">{en ? "Reading scripts…" : "正在读取生产稿…"}</p>;
  const scripts = data.episodes.filter(episode => episode.hasScript);
  const target = (n: number) => data.episodes.find(episode => episode.number === n);
  const locate = (n: number) => {
    const id = target(n)?.id;
    if (id) onLocate(id, undefined, "writing");
  };
  const selected = scripts.filter(e => range[0] <= e.number && e.number <= range[1]);
  const start = selected[0]?.number ?? range[0];
  const end = selected.at(-1)?.number ?? range[1];
  const reset = () => { setEstimate(undefined); setIssues(undefined); setUndo(undefined); setNotice(""); setError(""); };
  const reload = () => { reset(); setData(undefined); setRetry(r => r + 1); };
  async function submit(action: ContinuityAction) {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      if (beforeSend && !await beforeSend()) return;
      if (action.action === "estimate") {
        const result = await request<{ estimate: ContinuityEstimate }>(url, action);
        setEstimate(result.estimate);
      } else if (action.action === "diagnose") {
        const result = await request<{ issues: ContinuityIssue[] }>(url, action);
        setIssues(result.issues);
        setEstimate(undefined);
      } else {
        await request(url, action);
        invalidateStudioCache(url, true);
        reload();
        setNotice(label(action.episode) + (action.action === "apply"
          ? en ? " · Saved as a new version" : " · 已采用新版本，可重新检查"
          : en ? " · Restored" : " · 已恢复上版"));
      }
      if (action.action !== "estimate") {
        try { await onRefresh(); }
        catch { setError(en ? "Workspace refresh failed. Reload the page." : "工作台同步失败，请刷新页面查看最新结果。"); }
      }
    } catch (reason) {
      if (action.action === "diagnose") setEstimate(undefined);
      setError(reason instanceof Error ? reason.message : en ? "Request failed." : "请求失败。");
    } finally { submitting.current = false; setBusy(false); }
  }
  const params = { start, end, instruction: focus, revision: data.revision,
    model: model?.modelId ?? "", channelId: model?.channelId ?? "", locale: en ? "en" as const : "zh" as const };
  const lineLabel = (n: number, line: number) => label(n) + (en ? " · L" + line : " · 第 " + line + " 行");
  return <div className="space-y-3" aria-busy={busy}>
    <div className="flex items-center justify-between gap-2">
      <span>{en ? "Scripts" : "已有正文"} {scripts.length} / {data.episodes.length}</span>
      <Button size="xs" variant="ghost" disabled={busy} onClick={reload}><RefreshCw/>{en ? "Refresh" : "刷新资料"}</Button>
    </div>
    <MemoryBrowser {...{ data, url, en, locate, instruction }} />
    {notice && <p role="status" className="text-primary">{notice}</p>}
    {error && <p role="alert" className="text-destructive">{error}</p>}
    {!scripts.length ? <p className="text-muted-foreground">{en ? "Save a script to check its continuity." : "请先保存至少一集正文，再检查剧情。"}</p> : <>
      <div className="grid grid-cols-2 gap-2">
        {([start, end] as const).map((value, i) => <label className="grid min-w-0 gap-1" key={i}>
          {i ? en ? "Through" : "检查到" : en ? "From" : "从哪一集"}
          <NativeSelect size="sm" value={selected.length ? value : ""} disabled={busy} onChange={event => {
            const next = Number(event.target.value);
            reset();
            setRange(!selected.length ? [next, next] : i ? [Math.min(start, next), next] : [next, Math.max(end, next)]);
          }}>
            {!selected.length && <NativeSelectOption value="" disabled>{en ? "Choose" : "选择剧集"}</NativeSelectOption>}
            {scripts.map(e => <NativeSelectOption key={e.id} value={e.number}>{label(e.number)}</NativeSelectOption>)}
          </NativeSelect>
        </label>)}
      </div>
      <Textarea value={focus} maxLength={8000} disabled={busy} className="min-h-14 text-xs"
        placeholder={en ? "Optional focus, e.g. who knows the secret?" : "检查重点（可选），如谁提前知道了秘密？"}
        aria-label={en ? "Review focus" : "检查重点"} onChange={e => { reset(); setFocus(e.target.value); }} />
      {!model && <p className="text-muted-foreground">{en ? "Select a text model in chat first." : "请先在对话中选择文本模型。"}</p>}
      {!selected.length && <p>{en ? "No saved script in the requested range. Pick another episode." : "所选范围内没有正文，请另选剧集。"}</p>}
      {selected.length > 100 && <p>{en ? "Choose up to 100 scripts." : "请分批检查，每批最多 100 集。"}</p>}
      {estimate && <div className="space-y-1 rounded-md bg-muted/50 p-2" role="status">
        <p>{en ? "Scripts selected" : "检查有正文的剧集"} · {estimate.count}</p>
        {estimate.sampled.length > 0 && <p>{en ? "Opening and ending excerpts only" : "以下集数只检查首尾摘录，缩小范围可增加覆盖"} · {estimate.sampled.join("、")}</p>}
        {estimate.models.map((m, i) => <p key={i}>{i ? en ? "Fallback · " : "备用 · " : ""}{m.name} · {en ? "Est. " : "预估 "}¥{formatAmount(m.amount)}</p>)}
        <p className="text-muted-foreground">{en ? "One request, estimated at 8,192 output tokens. Actual usage may vary." : "按单次请求、输出 8192 Token 估算，按实际用量结算。"}</p>
      </div>}
      <div className="flex flex-wrap justify-end gap-2">
        {estimate && <Button variant="outline" size="sm" disabled={busy} onClick={() => setEstimate(undefined)}>{en ? "Cancel" : "取消"}</Button>}
        <Button size="sm" disabled={!model || busy || !selected.length || selected.length > 100} onClick={() => void submit(estimate
          ? { ...params, action: "diagnose", key: estimate.key } : { ...params, action: "estimate" })}>
          {busy ? en ? "Processing…" : "处理中…" : estimate ? en ? "Confirm review" : "确认检查" : en ? "Estimate review" : "检查前估价"}
        </Button>
      </div>
      {selected.filter(e => e.canUndo && !e.downstream.length && data.writable).map(e =>
        <div key={e.id} className="flex flex-wrap items-center gap-1.5">
          {undo === e.number && <Button size="xs" variant="ghost" onClick={() => setUndo(undefined)}>{en ? "Cancel" : "取消"}</Button>}
          <Button variant="outline" size="xs" disabled={busy} onClick={() => undo === e.number
            ? void submit({ action: "undo", episode: e.number, revision: data.revision }) : setUndo(e.number)}>
            <Undo2/>{label(e.number)} · {undo === e.number ? en ? "Confirm restore" : "确认恢复上版" : en ? "Undo revision" : "撤回改稿"}
          </Button>
        </div>)}
      {issues?.length === 0 && <p role="status">{en ? "No evidenced conflicts in the reviewed passages." : "本次检查的段落中未找到有原文证据的矛盾。"}</p>}
      {issues?.map((issue, index) => {
        const row = target(issue.episode);
        if (!row) return null;
        return <section key={index} className="space-y-2 border-t pt-3">
          <p className="font-medium">{categoryLabels[issue.category][en ? 1 : 0]} · {en ? issue.severity :
            { error: "矛盾", warning: "待核对", suggestion: "建议" }[issue.severity]}</p>
          <p>{issue.reason}</p>
          {([ [issue.relatedEpisode, issue.relatedLine, issue.evidence], [issue.episode, issue.line, issue.original] ] as const)
            .map(([n, line, text], i) => <div key={i} className="border-l-2 pl-2">
              <ScriptLocator key={n + "-" + line} {...{ data, url, en, locate }} episode={n} line={line}
                label={(i ? en ? "Original · " : "原句 · " : en ? "Evidence · " : "依据 · ") + lineLabel(n, line)} />
              <p className="whitespace-pre-wrap">{text}</p>
            </div>)}
          <label className="grid gap-1">{en ? "Proposed replacement" : "候选改稿"}
            <Textarea value={issue.replacement} maxLength={800} disabled={busy} className="text-xs"
              onChange={e => setIssues(issues.map((item, i) => i === index ? { ...item, replacement: e.target.value } : item))}/>
          </label>
          {row.downstream.length || !data.writable ? <p className="text-muted-foreground">{!data.writable
            ? en ? "Revision disabled." : "导演助手已停用改稿。"
            : en ? "Downstream production exists. The script is protected." : "已有" + row.downstream.join("、") + "，保留当前生产稿。"}</p>
            : <Button size="sm" variant="outline" disabled={busy || !issue.replacement.trim() || issue.replacement.trim() === issue.original}
              onClick={() => void submit({ action: "apply", episode: issue.episode, revision: data.revision,
                original: issue.original, replacement: issue.replacement })}>
              {en ? "Adopt this edit as a new version" : "只采用这一处，另存新版本"}
            </Button>}
        </section>;
      })}
    </>}
  </div>;
}
