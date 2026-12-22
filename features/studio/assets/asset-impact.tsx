"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import type { LinkageTarget } from "@/lib/studio/shot-linkage-contract";
import { ReviewDialog, useLinkage } from "../shot-linkage";
import type { StudioLocale } from "../types";

export function AssetImpact({ projectId, kind, assetId, locale, saved, onRefresh }: LinkageTarget & {
  projectId: string; locale: StudioLocale; saved?: boolean; onRefresh?: () => Promise<unknown> | void;
}) {
  const target = { kind, assetId };
  const en = locale === "en";
  const [open, setOpen] = useState(false);
  const { data, error, reload } = useLinkage(projectId, target);
  if (error) return <p role="alert" className="mt-2 text-xs">{error} <Button type="button" size="xs" variant="ghost" onClick={reload}>{en ? "Retry" : "重试"}</Button></p>;
  if (!data) return <p className="mt-2 text-xs text-muted-foreground">{en ? "Checking references…" : "正在核对引用…"}</p>;
  const { rows } = data;
  if (!rows.length) return saved ? null : <p className="mt-2 text-xs text-muted-foreground">{en ? "No linked shots." : "暂无关联镜头。"}</p>;
  const scenes = new Set(rows.map(row => row.episodeId + "/" + row.sceneId)).size;
  const media = rows.reduce((sum, row) => sum + row.media, 0);
  const summary = en ? scenes + " scenes · " + rows.length + " shots · " + media + " selected files"
    : "涉及 " + scenes + " 场 · " + rows.length + " 镜 · " + media + " 份已选素材";
  return <div className="mt-2 flex min-w-0 flex-wrap items-center gap-2 text-xs leading-5 text-muted-foreground">
    {saved ? <><span>{summary}</span><Button type="button" size="xs" variant="outline" onClick={() => setOpen(true)}>
      {en ? "Review & sync" : "核对与同步"}</Button></> :
      <details><summary className="cursor-pointer">{summary}</summary>
        <ul className="max-h-32 overflow-auto">{rows.map(row => <li key={row.id}>
          {en ? "Ep " + row.episode + " · Shot " + row.shot : "第 " + row.episode + " 集 · 镜 " + row.shot} · {row.description}
        </li>)}</ul>
      </details>}
    {!saved && <span>{en ? "Saving keeps prompts and selected media." : "保存设定会保留镜头原稿和已选素材。"}</span>}
    {open && <ReviewDialog projectId={projectId} locale={locale} target={target} onClose={() => { setOpen(false); reload(); }}
      onRefresh={onRefresh} />}
  </div>;
}
