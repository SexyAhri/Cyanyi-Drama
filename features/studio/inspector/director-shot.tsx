"use client";

import { formatAmount } from "@/lib/billing/display";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { performanceOf, type Direction, type ShotAction, type ShotQuote, type ShotResponse } from "@/lib/studio/director-shot-contract";
import { loadStudioStoryboard } from "../api";
import { getStudioModelLabel } from "../components/model-select";
import { invalidateStudioCache } from "../request-cache";
import type { StudioStoryboardPanel } from "../types";
import type { DirectorToolProps } from "./director-tool-props";

type Selection = { panel: StudioStoryboardPanel; version: number; undo: boolean };
type Field = "cameraMove" | "performance" | "sound";

async function shotRequest(url: string, body: ShotAction, signal?: AbortSignal): Promise<ShotResponse> {
  const res = await fetch(url, { method: "POST", body: JSON.stringify(body), signal,
    headers: { "Content-Type": "application/json" } });
  const data = await res.json();
  if (!res.ok) throw new Error(data.message);
  return data;
}

export function DirectorShot(props: DirectorToolProps) {
  const { snapshot, context, locale, beforeSend, model, models, instruction, onRefresh, onLocate } = props;
  const projectId = snapshot.project.id;
  const episodeId = context.episodeId!;
  const panelId = context.selection!.id;
  const url = "/api/projects/" + encodeURIComponent(projectId) + "/director-shot";
  const en = locale === "en";
  const [current, setCurrent] = useState<Selection>();
  const [reload, setReload] = useState(0);
  const [brief, setBrief] = useState(instruction?.slice(0,4000) ?? "");
  const [actor, setActor] = useState("");
  const [modelId, setModel] = useState(model?.id);
  const chosen = models.find(m => m.id === modelId) ?? model;
  const [quote, setQuote] = useState<ShotQuote>();
  const [draft, setDraft] = useState<Direction>();
  const [selected, select] = useState({ cameraMove: true, performance: true, sound: true });
  const [updatePrompt, setUpdatePrompt] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(true);
  const sending = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setBusy(true);
    setCurrent(undefined);
    setError("");
    setQuote(undefined);
    setDraft(undefined);
    void loadStudioStoryboard(projectId, episodeId, signal, true).then(async ({ storyboard }) => {
      const panel = storyboard?.panels.find(row => row.id === panelId);
      if (!panel || !storyboard) throw new Error(en ? "Shot unavailable" : "镜头不存在或已移除。");
      const version = storyboard.version;
      const result = await shotRequest(url, { action: "inspect", version, episodeId, panelId, updatedAt: panel.updatedAt }, signal);
      if (signal.aborted) return;
      setCurrent({ panel, version, undo: Boolean(result.undo) });
      setActor(panel.characters[0] ?? "");
      setUpdatePrompt(false);
    }).catch(cause => { if (!signal.aborted) setError(cause.message); })
      .finally(() => { if (!signal.aborted) setBusy(false); });
    return () => controller.abort();
  }, [en, projectId, episodeId, panelId, url, reload]);

  function reset() { setDraft(undefined); setQuote(undefined); setNotice(""); }
  const fields: Field[] = ["cameraMove", "performance", "sound"];
  const labels = {
    cameraMove: en ? "Camera" : "机位与运镜",
    performance: actor ? (en ? "Performance · " : "表演 · ") + actor : en ? "On-screen action" : "画面动作",
    sound: en ? "Add sound cue" : "追加音效",
  };
  const picked = fields.filter(field => selected[field]);
  const direction = draft ? picked.map(field => labels[field] + " · " + draft[field].trim()).join("\n") : "";
  const panel = current?.panel;
  const original = {
    cameraMove: panel?.cameraMove,
    performance: panel ? performanceOf(panel, actor) : "",
    sound: panel?.sfxCues.map(c => c.description).filter(Boolean).join(" / "),
  };

  async function run(action: "estimate" | "preview" | "apply" | "undo") {
    if (!current || sending.current || busy) return;
    sending.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      if (beforeSend && !await beforeSend()) return;
      const base = { episodeId, panelId, updatedAt: current.panel.updatedAt, version: current.version };
      if (action === "apply" || action === "undo") {
        const changes = { ...Object.fromEntries(picked.map(f => [f, draft?.[f]])),
          ...(updatePrompt ? { videoDirection: direction } : {}) };
        const result = await shotRequest(url, action === "undo" ? { action, ...base } :
          { action, ...base, actor: actor || undefined, changes });
        if (result.saved) {
          invalidateStudioCache(url, true);
          setNotice(action === "apply" ? en ? "Shot saved. Review the board before generating." : "已更新此镜，请复核分镜后再生成素材。"
            : en ? "Previous shot restored." : "已恢复修改前的镜头。");
          setReload(n => n+1);
          void onRefresh();
        }
      } else if (chosen) {
        const request = { ...base, actor: actor || undefined, channelId: chosen.channelId, model: chosen.modelId,
          instruction: brief, locale: en ? "en" as const : "zh" as const };
        const result = await shotRequest(url, action === "preview" && quote ?
          { ...request, action, key: quote.key } : { ...request, action: "estimate" });
        setQuote(result.quote);
        setDraft(result.direction);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : en ? "Request failed" : "操作未完成");
      setQuote(undefined);
    } finally { sending.current = false; setBusy(false); }
  }

  return <div className="space-y-3">
    {notice && <p role="status" className="text-primary">{notice}</p>}
    {current && panel && <>
      <div className="space-y-1 rounded-lg bg-muted/50 p-2.5">
        <div className="flex flex-wrap items-center gap-2 text-muted-foreground">
          <span>{[panel.shotType, panel.durationSeconds && panel.durationSeconds + "s", panel.locationName].filter(Boolean).join(" · ")}</span>
          <Button variant="link" size="xs" onClick={() => onLocate(episodeId,panelId)}>{en ? "Locate" : "定位原镜"}</Button>
          {current.undo && <Button variant="outline" size="xs" disabled={busy} onClick={() => void run("undo")}>{en ? "Undo last edit" : "撤回上次调整"}</Button>}
        </div>
        <p className="whitespace-pre-wrap">{panel.description || panel.videoPrompt}</p>
      </div>
      <fieldset disabled={busy} className="min-w-0 space-y-2">
        {panel.characters.length > 1 && <NativeSelect aria-label={en ? "Performer" : "表演角色"} value={actor}
          onChange={e => { setActor(e.target.value); reset(); }}>
          {panel.characters.map(name => <NativeSelectOption key={name} value={name}>{name}</NativeSelectOption>)}
        </NativeSelect>}
        <Textarea aria-label={en ? "Direction" : "调整要求"} value={brief} maxLength={4000}
          placeholder={en ? "Hold on the reaction before revealing the object…" : "例如，先拍人物反应，最后两秒才让观众看清桌上的物件。"}
          onChange={e => { setBrief(e.target.value); reset(); }} className="min-h-20 text-xs leading-5" />
        {!draft && <>
          {chosen ? <NativeSelect value={chosen.id} aria-label={en ? "Model" : "分析模型"}
            onChange={e => { setModel(e.target.value); reset(); }}>
            {models.map(m => <NativeSelectOption key={m.id} value={m.id}>{getStudioModelLabel(m)}</NativeSelectOption>)}
          </NativeSelect> : <p>{en ? "Configure a text model first." : "请先在模型渠道启用文本模型。"}</p>}
          {quote && <div className="text-muted-foreground">{quote.models.map((m,i) =>
            <p key={i}>{i ? en ? "Fallback " : "备用 " : ""}{m.name} · {en ? "Estimate " : "预估 "}¥{formatAmount(m.amount)}</p>)}</div>}
          <Button size="sm" disabled={busy || !chosen || !brief.trim()} onClick={() => void run(quote ? "preview" : "estimate")}>
            {quote ? en ? "Confirm and draft" : "确认生成改稿" : en ? "Estimate" : "估算改稿费用"}
          </Button>
        </>}
        {draft && <>
          <p>{draft.rationale}</p>
          {fields.map(field => <div className="space-y-1.5 border-t pt-2" key={field}>
            <label className="flex items-center gap-2 font-medium">
              <input type="checkbox" checked={selected[field]} onChange={e => select({ ...selected, [field]: e.target.checked })}/>
              {labels[field]}
            </label>
            <p className="text-muted-foreground">{en ? "Before · " : "原稿 · "}{original[field] || "—"}</p>
            <Textarea value={draft[field]} aria-label={labels[field]} maxLength={field === "performance" ? 1200 : 800}
              onChange={e => setDraft({ ...draft, [field]: e.target.value })} className="min-h-16 text-xs leading-5"/>
          </div>)}
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={updatePrompt} onChange={e => setUpdatePrompt(e.target.checked)}/>
            {en ? "Append selected notes to video prompt" : "把勾选的调度追加到视频提示词"}
          </label>
          {updatePrompt && <details><summary>{en ? "Video prompt changes" : "提示词变化"}</summary>
            <p className="whitespace-pre-wrap text-muted-foreground">{panel.videoPrompt}</p>
            <p className="whitespace-pre-wrap text-primary">+ {direction}</p></details>}
          <p className="text-muted-foreground">{en ? "Only this shot changes. The board returns to review. Existing images and videos are kept." : "仅更新此镜，分镜将回到待复核。保留已生成的图片和视频，不重新出片。"}</p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={reset}>{en ? "Discard" : "放弃改稿"}</Button>
            <Button size="sm" disabled={busy || !picked.length || picked.some(f => !draft[f].trim())} onClick={() => void run("apply")}>
              {en ? "Apply selected" : "采用所选修改"}
            </Button>
          </div>
        </>}
      </fieldset>
    </>}
    {busy && <p role="status">{en ? "Working…" : "正在处理…"}</p>}
    {error && <div role="alert" className="space-y-2">
      <p className="text-destructive">{error}</p>
      <Button variant="outline" size="xs" disabled={busy} onClick={() => setReload(n => n+1)}>{en ? "Reload shot" : "重新载入镜头"}</Button>
    </div>}
  </div>;
}
