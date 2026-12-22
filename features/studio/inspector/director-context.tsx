"use client";

import { ArrowUpRight, BookOpenText, ChevronRight, Clapperboard, Lightbulb, Pin, PinOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { getProjectArtStyleLabel, PROJECT_ART_STYLES } from "@/lib/projects/art-style";
import { cn } from "@/lib/utils";
import { getStageCopy } from "../i18n";
import type { StudioAgentContext, StudioLocale, StudioSelectionContext, WorkspaceSnapshot } from "../types";
import { directorAssistantCopy, getDirectorSuggestions } from "./director-assistant-copy";

export type DirectorFocus = "follow" | "episode" | "project" | StudioAgentContext;

export function directorContext(current: StudioAgentContext, focus: DirectorFocus): StudioAgentContext {
  if (typeof focus === "object") return focus;
  if (focus === "follow") return current;
  return {
    stageId: current.stageId, view: "workflow",
    ...(focus === "episode" && current.episodeId ? { episodeId: current.episodeId } : {}),
  };
}

type InspectorProps = {
  context: StudioAgentContext;
  locale: StudioLocale;
  snapshot: WorkspaceSnapshot;
};

export function DirectorContextBar({
  context, current, focus, onFocus, locale, snapshot, selections, onSelect, onEdit, busy,
}: InspectorProps & {
  current: StudioAgentContext;
  focus: DirectorFocus;
  onFocus: (focus: DirectorFocus) => void;
  selections?: StudioSelectionContext[];
  onSelect?: (item: StudioSelectionContext) => void;
  onEdit?: (item: StudioSelectionContext) => void;
  busy: boolean;
}) {
  const en = locale === "en";
  const text = directorAssistantCopy[locale];
  const episode = snapshot.project.episodes.find(row => row.id === context.episodeId);
  const stage = context.view === "canvas" ? text.canvas : getStageCopy(locale, context.stageId).title;
  const pinned = typeof focus === "object";
  const pinAction = pinned ? en ? "Unpin and follow" : "取消固定并跟随" : en ? "Pin current target" : "固定当前对象";
  const location = episode?.episodeNumber ? (en ? "Ep. " : "第 ") + episode.episodeNumber + (en ? "" : " 集") : "";
  const target = context.selection?.label || episode?.name || snapshot.project.name;
  const label = [location, stage, target].filter(Boolean).join(" · ");
  const canvasTargets = focus === "follow" && current.view === "canvas" && selections && onSelect;
  const modeLabel = en ? "Conversation focus" : "讨论范围";
  return (
    <div className="shrink-0 space-y-2 px-3 py-2">
      <div className="flex min-w-0 items-center gap-1.5 rounded-xl bg-muted/50 px-1 py-1">
        <div className="w-24 shrink-0">
          <NativeSelect aria-label={modeLabel} size="sm" value={pinned ? "pin" : String(focus)}
            contentClassName="min-w-32"
            className={cn("h-7 gap-0 border-0 bg-background px-2 shadow-xs", pinned && "text-primary")}
            onChange={event => {
              const value = event.target.value;
              if (value === "pin") onFocus(current);
              else if (value === "follow" || value === "episode" || value === "project") onFocus(value);
            }}>
            <NativeSelectOption value="follow">{en ? "Follow" : "跟随选择"}</NativeSelectOption>
            <NativeSelectOption value="pin" disabled={!current.episodeId && !current.selection && !pinned}>
              {pinned ? en ? "Pinned" : "已固定" : en ? "Pin" : "固定对象"}
            </NativeSelectOption>
            <NativeSelectOption value="episode" disabled={!current.episodeId}>{en ? "Episode" : "整集"}</NativeSelectOption>
            <NativeSelectOption value="project">{en ? "Project" : "全项目"}</NativeSelectOption>
          </NativeSelect>
        </div>
        <div className="min-w-0 flex-1 px-1" aria-label={text.context} title={label} data-director-target>
          <span className="flex min-w-0 items-center gap-1 text-[10px] leading-4 text-muted-foreground">
            {location && <>{location}<ChevronRight className="size-2.5" /></>}{stage}
          </span>
          <span className="block truncate text-xs leading-4 font-medium">{target}</span>
        </div>
        {(pinned || current.selection || current.episodeId) && (
          <Button type="button" aria-label={pinAction} title={pinAction} size="icon-sm" variant="ghost"
            className={pinned ? "text-primary" : "text-muted-foreground"} aria-pressed={pinned}
            onClick={() => onFocus(pinned ? "follow" : current)}>
            {pinned ? <PinOff /> : <Pin />}
          </Button>
        )}
      </div>
      {canvasTargets && (
        <div className="flex min-w-0 items-center gap-2">
          <div className="min-w-0 flex-1">
            <NativeSelect aria-label={text.target} disabled={busy || selections.length === 0} size="sm"
              value={context.canvasNodeId ?? ""} className="h-8" title={text.targetHint}
              onChange={event => {
                const target = selections.find(item => (item.metadata?.canvasNodeId ?? item.id) === event.target.value);
                if (target) onSelect(target);
              }}>
              <NativeSelectOption value="" disabled>{selections.length ? text.pickTarget : text.noTargets}</NativeSelectOption>
              {selections.map(item => {
                const id = String(item.metadata?.canvasNodeId ?? item.id);
                return <NativeSelectOption key={id} value={id}>{item.label}</NativeSelectOption>;
              })}
            </NativeSelect>
          </div>
          {context.selection?.kind === "panel" && onEdit && (
            <Button type="button" size="sm" variant="outline" disabled={busy}
              onClick={() => { if (context.selection) onEdit(context.selection); }}>
              {text.editShot}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

type IdeasProps = {
  context: StudioAgentContext;
  locale: StudioLocale;
  onPick: (prompt: string) => void;
  busy: boolean;
};

export function DirectorShortcuts({ context, locale, onPick, busy }: IdeasProps) {
  const label = locale === "en" ? "Suggestions" : "快捷提问";
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button type="button" variant="ghost" size="icon-sm" title={label} aria-label={label} disabled={busy} />}>
        <Lightbulb />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {getDirectorSuggestions(context, locale).map(item => (
          <DropdownMenuItem key={item.title} onClick={() => onPick(item.prompt)}>
            <ArrowUpRight />{item.title}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function DirectorIdeas({ context, locale, snapshot, onPick, busy }: IdeasProps & InspectorProps) {
  const en = locale === "en";
  const project = snapshot.project;
  const episode = project.episodes.find(row => row.id === context.episodeId);
  const style = project.config.artStyle;
  const known = PROJECT_ART_STYLES.some(item => item.id === style);
  const visual = style && getProjectArtStyleLabel(style, en ? "en" : "zh");
  const suggestions = getDirectorSuggestions(context, locale);
  const title = episode?.name ?? project.name;
  return (
    <div className="mx-auto flex min-h-full w-full max-w-md flex-col justify-center gap-3 py-2">
      <div className={cn("relative isolate flex min-h-24 items-end overflow-hidden rounded-xl p-3.5",
        known ? "h-[clamp(7.5rem,18vh,12rem)] bg-black text-white [@media(max-height:640px)]:h-20 [@media(max-height:640px)]:min-h-20" : "bg-muted/70")}>
        {known && <>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={"/art-styles/" + style + ".webp"} width={512} height={288} alt=""
            className="absolute inset-0 -z-20 size-full object-cover object-[center_38%]" />
          <div className="absolute inset-0 -z-10 bg-linear-to-t from-black/90 via-black/25 to-transparent" />
        </>}
        <div className="min-w-0">
          {visual && <span className="flex min-w-0 items-center gap-1.5 text-[11px] leading-5 opacity-90">
            <Clapperboard className="size-3.5 shrink-0" />
            <span className="truncate">{en ? "Project style · " : "项目画风 · "}{visual}</span>
          </span>}
          <p className="truncate text-base leading-6 font-medium" title={title}>{title}</p>
        </div>
      </div>
      <div className="grid gap-1.5">
        {suggestions.map((item, index) => {
          const Icon = [BookOpenText, Clapperboard, Lightbulb][index % 3];
          return (
            <button key={item.title} type="button" title={item.prompt} disabled={busy}
              onClick={() => onPick(item.prompt)}
              className="group flex w-full items-center gap-3 rounded-xl bg-muted/40 px-3.5 py-3 text-left text-[13px] transition-colors outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50">
              <Icon className="size-4 shrink-0 text-primary" />
              <span className="min-w-0 flex-1">{item.title}</span>
              <ArrowUpRight className="size-4 text-muted-foreground group-hover:text-foreground" />
            </button>
          );
        })}
      </div>
    </div>
  );
}
