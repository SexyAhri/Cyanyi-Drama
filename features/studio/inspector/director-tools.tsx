"use client";

import { ArrowLeft, BookPlus, ScanLine, Clapperboard, ListChecks, ScanText } from "lucide-react";
import { lazy, Suspense } from "react";
import { Button } from "@/components/ui/button";
import type { DirectorTool } from "@/lib/studio/director-intent";
import type { DirectorToolProps } from "./director-tool-props";
import { DirectorWarnings } from "./director-warnings";

const tools = {
  extension: { icon: BookPlus, zh: "追加策划", en: "Extend outline", view: lazy(() => import("./director-extension").then(m => ({ default: m.DirectorExtension }))) },
  continuity: { icon: ScanText, zh: "剧本医生", en: "Script review", view: lazy(() => import("./director-continuity").then(m => ({ default: m.DirectorContinuity }))) },
  shot: { icon: Clapperboard, zh: "调整镜头", en: "Direct shot", view: lazy(() => import("./director-shot").then(m => ({ default: m.DirectorShot }))) },
  linkage: { icon: ScanLine, zh: "制作检查", en: "Shot checks", view: lazy(() => import("../shot-linkage").then(m => ({ default: m.DirectorLinkage }))) },
  production: { icon: ListChecks, zh: "制作计划", en: "Production plan", view: lazy(() => import("./director-production").then(m => ({ default: m.DirectorProduction }))) },
};

export function DirectorTools({ context, locale, snapshot, busy, onOpen, onLocate, active, videoModel }: Pick<DirectorToolProps,
  "context" | "locale" | "snapshot" | "onLocate"> & {
    busy: boolean; onOpen: (tool: DirectorTool) => void; active: boolean;
    videoModel?: DirectorToolProps["model"];
  }) {
  const selected = context.episodeId && context.selection?.kind === "panel";
  const order: DirectorTool[] = selected ? ["shot", "linkage", "continuity", "production", "extension"]
    : context.stageId === "writing" ? ["extension", "continuity", "linkage", "production"] : ["linkage", "production", "continuity", "extension"];
  return <div className="shrink-0 px-3 pb-1">
    <div className="flex flex-wrap gap-1" role="group" aria-label={locale === "en" ? "Director tools" : "导演工具"}>
      {order.map(id => {
        const tool = tools[id];
        return <Button key={id} type="button" size="xs" variant="outline"
          className="gap-1 px-1.5 text-xs font-normal" disabled={busy} onClick={() => onOpen(id)}>
          <tool.icon aria-hidden className="size-3 text-muted-foreground" />{locale === "en" ? tool.en : tool.zh}
        </Button>;
      })}
    </div>
    {active && <DirectorWarnings {...{ snapshot, context, locale, onLocate, videoModel }} />}
  </div>;
}

export function DirectorWorkbench({ tool, close, ...props }: DirectorToolProps & { tool: DirectorTool; close: () => void }) {
  const en = props.locale === "en";
  const episode = props.snapshot.project.episodes.find(ep => ep.id === props.context.episodeId);
  const View = tools[tool].view;
  const scope = tool === "extension" || tool === "continuity" || tool === "linkage" || !episode
    ? en ? "Project" : "全项目"
    : [(en ? "Ep. " : "第 ") + episode.episodeNumber + (en ? "" : " 集"), tool === "shot" && props.context.selection?.label].filter(Boolean).join(" · ");
  return <>
    <div className="flex shrink-0 items-center gap-2 border-b px-3 py-2 text-xs">
      <Button variant="ghost" size="xs" onClick={close}><ArrowLeft />{en ? "Chat" : "返回对话"}</Button>
      <strong className="font-medium">{en ? tools[tool].en : tools[tool].zh}</strong>
      <span className="ml-auto min-w-0 truncate text-muted-foreground" title={scope}>{scope}</span>
    </div>
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3 text-xs leading-5 [overflow-wrap:anywhere]">
      <Suspense fallback={<p role="status">{en ? "Loading…" : "正在加载…"}</p>}>
        <View {...props}/>
      </Suspense>
    </div>
  </>;
}
