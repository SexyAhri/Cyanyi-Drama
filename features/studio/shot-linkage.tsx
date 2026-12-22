"use client";

import { ArrowUpRight, RefreshCw } from "lucide-react";
import { createContext, useContext, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { readBindings } from "@/lib/production/visual-bindings";
import { canApply, inScope, type LinkageMode, type LinkagePreview, type LinkageRow,
  type LinkageScope, type LinkageTarget } from "@/lib/studio/shot-linkage-contract";
import type { DirectorToolProps } from "./inspector/director-tool-props";
import { invalidateStudioCache } from "./request-cache";
import type { StudioLocale, StudioStoryboardPanel } from "./types";

type Common = { projectId: string; locale: StudioLocale; onRefresh?: DirectorToolProps["onRefresh"] };
export const LinkageNavigation = createContext<DirectorToolProps["onLocate"] | undefined>(undefined);

export function useLinkage(projectId: string, target?: LinkageTarget, director = false) {
  const endpoint = "/api/projects/" + encodeURIComponent(projectId) + "/shot-linkage";
  const url = endpoint + (target ? "?" + new URLSearchParams(target) : director ? "?director=1" : "");
  const [data, setData] = useState<LinkagePreview>();
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0);
  function reload() { setError(""); setData(undefined); setVersion(value => value + 1); }
  useEffect(() => {
    const controller = new AbortController();
    void fetch(url, { signal: controller.signal, cache: "no-store" }).then(async response => {
      const body = await response.json();
      if (!response.ok) throw new Error(body.message);
      if (!controller.signal.aborted) setData(body);
    }).catch(reason => { if (!controller.signal.aborted) setError(reason.message); });
    return () => controller.abort();
  }, [url, version]);
  return { data, error, reload, endpoint };
}

function label(row: LinkageRow, en: boolean) {
  return en ? "Ep " + row.episode + " · Scene " + row.scene + " · Shot " + row.shot :
    "第 " + row.episode + " 集 · " + row.scene + " 场 · 镜 " + String(row.shot).padStart(2, "0");
}

type ReviewProps = Common & {
  target?: LinkageTarget; panelId?: string; onLocate?: DirectorToolProps["onLocate"]; director?: boolean;
};
const areas = {
  props: ["道具", "Props"], appearance: ["造型", "Appearance"], lighting: ["光线", "Lighting"],
  transition: ["衔接", "Continuity"], frame: ["首帧", "Frame"], voice: ["配音", "Voice"],
  lipsync: ["口型", "Lip sync"], source: ["上游", "Source"],
};

export function LinkageReview(props: ReviewProps) {
  const { projectId, locale, target, director } = props;
  const { data, reload, error, endpoint } = useLinkage(projectId, target, director);
  const [notice, setNotice] = useState("");
  const en = locale === "en";
  return <div className="min-w-0 space-y-2 text-xs leading-5 wrap-anywhere">
    {notice && <p role="status" className="text-primary">{notice}</p>}
    {error ? <p role="alert">{error} <Button size="xs" variant="outline" onClick={reload}>{en ? "Retry" : "重试"}</Button></p> :
      !data ? <p role="status">{en ? "Checking…" : "正在核对…"}</p> :
      !data.rows.length ? <p>{target ? en ? "No linked shots" : "暂无关联镜头" : en ? "Create a storyboard first." : "先生成分镜再检查。"}</p> :
      <ReviewList key={data.revision} {...props} data={data} endpoint={endpoint} reload={reload} onSaved={setNotice} />}
  </div>;
}

function ReviewList({ projectId, locale, target, director, panelId, onLocate, onRefresh, data, endpoint, reload, onSaved }:
  ReviewProps & { data: LinkagePreview; endpoint: string; reload: () => void; onSaved: (notice: string) => void }) {
  const en = locale === "en";
  const locate = useContext(LinkageNavigation) ?? onLocate;
  const [focus, setFocus] = useState(panelId ?? data.rows.find(row => row.issues.length)?.id ?? data.rows[0].id);
  const anchor = data.rows.find(row => row.id === focus);
  const [scope, setScope] = useState<LinkageScope>(director ? "series" : "shot");
  const [mode, setMode] = useState<LinkageMode>(director && data.rows.some(row => canApply(row, "repair")) ? "repair" : "sync");
  const [ids, setIds] = useState<string[]>([]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [issuesOnly, setIssuesOnly] = useState(director && data.rows.some(row => row.issues.length));
  if (!anchor) return <p>{en ? "Shot changed. Reopen to review." : "镜头已变化，请重新打开。"}</p>;
  const activeId = anchor.id;
  const rows = data.rows.filter(row => inScope(row, anchor, scope));
  const issues = rows.reduce((sum, row) => sum + row.issues.length, 0);
  const visible = rows.filter(row => !issuesOnly || row.issues.length);
  const eligible = visible.filter(row => canApply(row, mode));
  const selected = eligible.filter(row => ids.includes(row.id));
  const adopted = selected.reduce((sum, row) => sum + row.media, 0);
  function reset() { setIds([]); setError(""); }
  async function apply() {
    if (!selected.length || pending) return;
    setPending(true);
    setError("");
    try {
      const response = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ revision: data.revision, anchor: activeId, scope, mode, target,
          ...(director && { director: true }), ids: selected.map(row => row.id) }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message);
      invalidateStudioCache("/api/projects/" + projectId, true);
      onSaved(en ? "Updated " + result.changed + " shots. Previous versions saved." :
        "已更新 " + result.changed + " 镜，原版可在分镜历史中恢复。");
      reload();
      await onRefresh?.();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "同步失败"); }
    finally { setPending(false); }
  }
  return <fieldset className="min-w-0 space-y-3" disabled={pending}>
    <div className="flex flex-wrap items-center gap-1">
      {(["shot", "scene", "episode", "series"] as const).map((key, index) =>
        <Button type="button" key={key} size="xs" aria-pressed={scope === key}
          variant={scope === key ? "default" : "ghost"} onClick={() => { reset(); setScope(key); setIssuesOnly(false); }}>
          {(en ? ["Shot", "Scene", "Episode", "Series"] : ["单镜", "单场", "单集", "全剧"])[index]}
        </Button>)}
      <Button size="icon-xs" type="button" variant="ghost" className="ml-auto" aria-label={en ? "Refresh" : "刷新预览"} onClick={reload}><RefreshCw /></Button>
    </div>
    {scope !== "series" && <select aria-label={en ? "Choose shot" : "选择镜头"} value={activeId}
      className="w-full min-w-0 max-w-full rounded-md border bg-background px-2 py-1.5"
      onChange={event => { reset(); setFocus(event.target.value); setIssuesOnly(false); }}>
      {data.rows.map(row => <option key={row.id} value={row.id}>{label(row, en)} · {row.description.slice(0, 16)}</option>)}
    </select>}
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-muted-foreground">{en ? rows.length + " shots · " + issues + " issues" : rows.length + " 镜 · " + issues + " 项待核对"}</span>
      {director && <label className="ml-auto flex items-center gap-1"><input type="checkbox" checked={!!issuesOnly}
        onChange={event => { reset(); setIssuesOnly(event.target.checked); }} />{en ? "Issues only" : "仅看问题"}</label>}
    </div>
    {director && !issues && <p className="text-muted-foreground">{en ? "No issues found in script or shot metadata." : "分镜文字和关联记录中未发现明显冲突。"}</p>}
    {(mode === "repair" || visible.some(row => row.added.length || row.removed.length)) && <div className="flex flex-wrap gap-1">
      {(["repair", "sync"] as const).map(key => <Button key={key} type="button" size="xs" aria-pressed={key === mode}
        variant={key === mode ? "default" : "outline"} onClick={() => { reset(); setMode(key); }}>
        {key === "repair" ? en ? "Links only" : "仅修复关联" : en ? "Include visual cues" : "同时同步外观提示"}</Button>)}
    </div>}
    {eligible.length > 1 && <label className="flex w-fit items-center gap-2">
      <input type="checkbox" checked={selected.length === eligible.length}
        onChange={event => setIds(event.target.checked ? eligible.map(row => row.id) : [])} />
      {en ? "Select available" : "全选可更新镜头"} · {eligible.length}
    </label>}
    <ul className="max-h-[42dvh] min-w-0 divide-y overflow-y-auto overscroll-contain border-y">
      {!visible.length && <li className="py-2 text-muted-foreground">{en ? "No matching shots" : "当前筛选下没有镜头"}</li>}
      {visible.map(row => <li key={row.id} className="min-w-0 space-y-1 py-2 pr-1">
        <div className="flex flex-wrap items-center gap-x-2">
          <label className="flex min-w-0 items-center gap-1.5 font-medium">
            {canApply(row, mode) && <input type="checkbox" checked={ids.includes(row.id)}
              onChange={event => setIds(event.target.checked ? [...ids, row.id] : ids.filter(id => id !== row.id))} />}
            {label(row, en)}
          </label>
          {row.media > 0 && <span className="text-muted-foreground">{row.media}{en ? " selected" : " 份已选素材"}</span>}
          {locate && <Button size="xs" variant="ghost" type="button" className="ml-auto" onClick={() => locate(row.episodeId, row.id, "shots")}>
            {en ? "Locate" : "定位"}<ArrowUpRight /></Button>}
        </div>
        <p className="line-clamp-2 text-muted-foreground" title={row.description}>{row.description}</p>
        {row.issues.filter(issue => issue.area !== "props").map((issue, index) =>
          <div key={index} className="flex flex-wrap items-center gap-x-1">
            <span className="font-medium text-primary">{areas[issue.area][en ? 1 : 0]} · {issue.review ? en ? "Review" : "待核实" : en ? "Detected" : "已发现"}</span>
            {issue.message}
            {locate && (issue.area === "voice" || issue.area === "lipsync") &&
              <Button size="xs" type="button" variant="link" onClick={() => locate(row.episodeId, row.id, "audio")}>{en ? "Audio" : "核对声音"}</Button>}
          </div>)}
        {row.removed.length > 0 && <p>{en ? "Possible false match, unlink " : "疑似误关联，拟移除 "}{row.removed.join("、")}</p>}
        {row.added.length > 0 && <p className="text-primary">{en ? "Proposed links · " : "拟补关联 · "}{row.added.join("、")}</p>}
        {row.blocked && <p className="text-muted-foreground">{en ? "Skipped" : "跳过"} · {row.blocked}</p>}
        {mode === "sync" && row.cues.length > 0 && <details>
          <summary className="cursor-pointer text-primary">{en ? "Visual cues" : "外观提示对照"} · {row.cues.map(item => item.name).join("、")}</summary>
          {row.cues.map((item, index) => <div className="space-y-1 py-1" key={index}>
            <p className="text-muted-foreground">{en ? "Current · " : "当前 · "}{item.before || (en ? "None" : "未附加")}</p>
            <p>{en ? "New · " : "同步后 · "}{item.after || (en ? "None" : "无附加提示")}</p>
          </div>)}
        </details>}
      </li>)}
    </ul>
    {error && <p role="alert" className="text-destructive">{error}</p>}
    {eligible.length > 0 && <div className="flex flex-wrap items-center gap-2">
      <p className="min-w-0 flex-[1_1_12rem] text-muted-foreground">
        {mode === "sync" ? en ? "Keep draft text. Add cues to future requests." : "保留原稿，外观提示用于后续生成。" : en ? "Update references only." : "仅修改关联和参考图槽位。"}
        {adopted > 0 && (en ? " Keep " + adopted + " selected files for review." : "保留 " + adopted + " 份素材并标为待复核。")}
        {en ? " No generation or charges." : "不生成，不扣费。"}
      </p>
      <Button size="sm" type="button" disabled={!selected.length} onClick={() => void apply()}>
        {pending ? en ? "Saving…" : "保存中…" : (en ? "Confirm " : "确认更新 ") + selected.length + (en ? " shots" : " 镜")}
      </Button>
    </div>}
  </fieldset>;
}

export function DirectorLinkage({ snapshot, context, locale, onLocate, onRefresh }: DirectorToolProps) {
  return <LinkageReview projectId={snapshot.project.id} director locale={locale} onLocate={onLocate} onRefresh={onRefresh}
    panelId={context.selection?.kind === "panel" ? context.selection.id : undefined} />;
}

export function ReviewDialog({ onClose, ...props }: ReviewProps & { onClose: () => void }) {
  return <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
    <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-xl">
      <DialogHeader><DialogTitle>{props.locale === "en" ? "Review linked shots" : "核对关联镜头"}</DialogTitle></DialogHeader>
      <LinkageReview {...props} />
    </DialogContent>
  </Dialog>;
}

export function ShotLinkage({ panel, ...props }: Common & { panel: StudioStoryboardPanel }) {
  const [open, setOpen] = useState(false);
  const en = props.locale === "en";
  const binding = readBindings(panel.worldContext);
  const synced = binding.links.filter(item => item.cue);
  const stale = binding.pending?.length || panel.status === "stale";
  if (!stale && !synced.length) return null;
  return <div className="mb-3 space-y-1 border-b pb-2 text-xs leading-5">
    <div className="flex flex-wrap items-center gap-2">
      {stale && <span>{en ? "Upstream changes to review" : "上游已变更，需复核本镜"}</span>}
      <Button type="button" variant="outline" size="xs" onClick={() => setOpen(true)}>{en ? "Check links" : "核对关联"}</Button>
    </div>
    {!!synced.length && <details><summary className="cursor-pointer text-muted-foreground">{en ? "Synced cues" : "已同步外观提示"} · {synced.map(link => link.name).join("、")}</summary>
      {synced.map(link => <p key={link.kind + link.id}>{link.cue}</p>)}</details>}
    {open && <ReviewDialog {...props} panelId={panel.id} onClose={() => setOpen(false)} />}
  </div>;
}
