"use client";

import { useState, type ReactElement } from "react";
import { BookOpenCheck, Check, Clapperboard, Clock3, Images, MessageCircle, RotateCcw, Undo2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import type { StorySetup } from "@/lib/studio/production-input";
import type { StudioLocale } from "../types";
import { DEFAULT_SETUP, SCRIPT_TRENDING_TOPICS, setupBrief, setupFromInspiration } from "./script-setup-data";
import { FormatFields, StoryFields, applySetupNumbers, readSetupNumbers } from "./script-setup-fields";
import { OriginalStoryIdeas, ProjectLook, ScriptPresetLibrary, type ScriptInspiration } from "./script-preset-library";

export { DEFAULT_SETUP, SCRIPT_TRENDING_TOPICS };

const setupPages = ["story", "narrative", "format"] as const;
type Page = (typeof setupPages)[number];
type OnApply = (brief: string, setup: StorySetup) => void;

type SetupProps = {
  locale: StudioLocale;
  initialSetup?: StorySetup;
  adoptedSetup?: StorySetup;
  previewIdeas?: boolean;
  projectArtStyle: string;
  projectSeconds?: number;
  trigger?: ReactElement;
  applyLabel?: string;
  onApply: OnApply;
  onDiscuss?: OnApply;
};

export function ScriptSetupDialog(props: SetupProps) {
  const [open, setOpen] = useState(false);
  const [seed, setSeed] = useState<ScriptInspiration>();
  const en = props.locale === "en";
  return (
    <Dialog open={open} onOpenChange={next => { setOpen(next); setSeed(undefined); }}>
      <DialogTrigger render={props.trigger ?? (
        <Button type="button" size="sm" variant="ghost" className="h-7 gap-1.5 px-2 text-xs">
          <Clapperboard className="size-3.5" />{en ? "Script setup" : "剧本设定器"}
        </Button>
      )} />
      {props.previewIdeas && <OriginalStoryIdeas locale={props.locale} onPick={topic => {
        setSeed(topic);
        setOpen(true);
      }} />}
      <DialogContent showCloseButton={false} data-script-setup
        className="flex h-[min(52rem,calc(100dvh-2.5rem))] min-h-0 w-[calc(100%-2.5rem)] max-w-[72rem] flex-col gap-0 overflow-hidden bg-[var(--canvas)] p-0 max-sm:h-[100dvh] max-sm:w-full max-sm:max-w-none max-sm:rounded-none sm:max-w-[72rem]">
        {open && <ScriptSetupEditor {...props} seed={seed} onClose={() => setOpen(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function ScriptSetupEditor({
  locale, applyLabel, initialSetup, adoptedSetup, seed, onApply, onDiscuss, projectArtStyle, projectSeconds = 120, onClose,
}: SetupProps & { seed?: ScriptInspiration; onClose: () => void }) {
  const en = locale === "en";
  const initial = { ...(initialSetup ?? DEFAULT_SETUP), artStyle: projectArtStyle };
  const [setup, setSetup] = useState<StorySetup>(() => seed ? setupFromInspiration(initial, seed, locale) : initial);
  const [numbers, setNumbers] = useState(() => readSetupNumbers(setup));
  const [selected, setSelected] = useState<ScriptInspiration | undefined>(() => seed ??
    SCRIPT_TRENDING_TOPICS.find(item => item.idea === setup.storyIdea || item.ideaEn === setup.storyIdea));
  const [undo, setUndo] = useState<{ setup: StorySetup; numbers: typeof numbers; selected?: ScriptInspiration } | undefined>(
    () => seed ? { setup: initial, numbers: readSetupNumbers(initial) } : undefined);
  const [page, setPage] = useState<Page>("story");
  const [showIdeas, setShowIdeas] = useState(() => !seed || !window.matchMedia("(max-width: 47.99rem)").matches);
  const [offerIdea, setOfferIdea] = useState(Boolean(seed));
  const result = applySetupNumbers(setup, numbers);
  const source = adoptedSetup && { ...adoptedSetup, artStyle: projectArtStyle };
  const sourceMatches = source && result && JSON.stringify(source) === JSON.stringify(result);
  const editor = { setup, locale, onChange: (patch: Partial<StorySetup>) => {
    setSetup(value => ({ ...value, ...patch }));
    setUndo(undefined);
  } };
  const suggestion = en ? selected?.ideaEn : selected?.idea;
  const pageLabels = en ? ["Story", "Narrative", "Format"] : ["故事设定", "叙事设计", "篇幅与制作"];
  const total = result ? result.episodeCount * (result.productionConstraints?.targetDurationSeconds ?? projectSeconds) : 0;

  function pick(topic: ScriptInspiration) {
    setUndo({ setup, numbers, selected });
    const next = setupFromInspiration(setup, topic, locale);
    setOfferIdea(next.storyIdea !== (en ? topic.ideaEn : topic.idea));
    setSetup(next);
    setSelected(topic);
    setPage("story");
    if (window.matchMedia("(max-width: 47.99rem)").matches) setShowIdeas(false);
  }

  function apply(callback: OnApply) {
    if (!result) return;
    const next = { ...result, storyIdea: result.storyIdea.trim(), creativeNotes: result.creativeNotes?.trim() || undefined };
    callback(setupBrief(next, locale), next);
    onClose();
  }

  return <>
    <header className="flex min-w-0 shrink-0 items-center gap-3 px-3.5 py-3 sm:gap-5 sm:px-6 sm:py-4">
      <DialogTitle className="shrink-0">{en ? "Script setup" : "剧本设定器"}</DialogTitle>
      <Button type="button" size="sm" className="h-8 px-2 text-xs" variant={showIdeas ? "secondary" : "ghost"}
        aria-pressed={showIdeas} aria-label={en ? "Inspiration" : "灵感库"} onClick={() => setShowIdeas(value => !value)}>
        <Images className="size-4" /><span className="hidden sm:inline">{showIdeas ? en ? "Hide ideas" : "收起灵感" : en ? "Browse ideas" : "浏览灵感"}</span>
      </Button>
      <div className="ml-auto flex min-w-0 items-center"><ProjectLook artStyle={projectArtStyle} locale={locale} /></div>
      <DialogClose aria-label={en ? "Close" : "关闭"} render={<Button type="button" variant="ghost" size="icon-sm" />}><X /></DialogClose>
    </header>
    <div className={cn("grid min-h-0 flex-1 overflow-hidden", showIdeas
      ? "grid-rows-[auto_minmax(0,1fr)] md:grid-cols-[minmax(15rem,31%)_minmax(0,1fr)] md:grid-rows-[minmax(0,1fr)]"
      : "grid-cols-1 grid-rows-[minmax(0,1fr)]")}>
      {showIdeas && <ScriptPresetLibrary selected={selected} locale={locale} onPick={pick} />}
      <div className="mx-auto flex h-full min-h-0 w-full max-w-[55rem] min-w-0 flex-col">
        <div role="group" aria-label={en ? "Sections" : "设定分区"}
          className="mx-3.5 flex shrink-0 gap-1 rounded-xl bg-muted/60 p-1 sm:mx-6 md:mt-3">
          {setupPages.map((key, index) => (
            <button key={key} type="button" aria-pressed={page === key} onClick={() => setPage(key)}
              className={cn("h-8 min-w-0 flex-1 rounded-lg px-1 text-xs font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring sm:h-9 sm:text-sm",
                key === page ? "bg-background text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground")}>
              {pageLabels[index]}{key === "format" && !result && <span className="ml-1 text-destructive">!</span>}
            </button>
          ))}
        </div>
        <div key={page + (selected?.image ?? "")} data-setup-editor
          className="min-h-0 flex-1 space-y-5 overflow-x-hidden overflow-y-auto overscroll-contain px-3.5 py-4 sm:px-6 sm:py-5">
          {page === "story" && offerIdea && suggestion && setup.storyIdea !== suggestion && (
            <div className="flex flex-wrap items-center gap-2 rounded-lg bg-muted/50 p-3 text-xs leading-5">
              <span className="min-w-40 flex-1 wrap-anywhere text-muted-foreground">{suggestion}</span>
              <Button type="button" size="sm" variant="outline" onClick={() => {
                setUndo({ setup, numbers, selected });
                setSetup({ ...setup, storyIdea: suggestion });
                setOfferIdea(false);
              }}>{en ? "Replace idea" : "替换当前创意"}</Button>
            </div>
          )}
          {page === "format"
            ? <FormatFields {...editor} values={numbers} onNumbers={next => { setNumbers(next); setUndo(undefined); }}
                projectSeconds={projectSeconds} />
            : <StoryFields {...editor} page={page} />}
        </div>
      </div>
    </div>
    <footer className="flex shrink-0 flex-wrap items-center gap-2 bg-muted/25 px-3.5 py-3 sm:gap-3 sm:px-6 sm:py-4">
      <Button type="button" size="sm" variant="ghost" className="h-8 gap-1.5 px-1.5 text-xs text-muted-foreground"
        onClick={() => {
          setOfferIdea(false);
          if (undo) {
            setSetup(undo.setup); setNumbers(undo.numbers); setSelected(undo.selected); setUndo(undefined);
          } else {
            setUndo({ setup, numbers, selected });
            setSetup({ ...DEFAULT_SETUP, artStyle: projectArtStyle }); setNumbers(readSetupNumbers(DEFAULT_SETUP)); setSelected(undefined);
          }
        }}>
        {undo ? <Undo2 /> : <RotateCcw />}{undo ? en ? "Undo" : "撤销" : en ? "Reset" : "重置"}
      </Button>
      {source && (
        <Button type="button" size="sm" variant="ghost" disabled={!!sourceMatches}
          title={en ? "Load this episode’s adopted story setup" : "从本集已采用的策划中载入原始设定"}
          className="h-8 gap-1.5 px-1.5 text-xs"
          onClick={() => {
            setUndo({ setup, numbers, selected });
            setSetup(source);
            setNumbers(readSetupNumbers(source));
            setSelected(SCRIPT_TRENDING_TOPICS.find(item => item.idea === source.storyIdea || item.ideaEn === source.storyIdea));
            setOfferIdea(false);
            setPage("story");
          }}>
          <BookOpenCheck />{en ? "From plan" : "本集设定"}
        </Button>
      )}
      {result ? (
        <span aria-live="polite" className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground tabular-nums">
          <Clock3 className="hidden size-3.5 sm:block" />{result.episodeCount}{en ? " ep" : " 集"}
          <span className="hidden sm:inline">× {total / result.episodeCount}{en ? "s" : " 秒"}</span>
          <span>· {Math.floor(total / 60)}{en ? "m" : " 分"}{total % 60 ? (total % 60) + (en ? "s" : " 秒") : ""}</span>
        </span>
      ) : (
        <button type="button" className="text-xs text-destructive underline" onClick={() => setPage("format")}>
          {en ? "Check format" : "检查篇幅与制作"}
        </button>
      )}
      <div className="ml-auto flex min-w-0 flex-wrap justify-end gap-2">
        <Button type="button" variant="ghost" className="hidden sm:inline-flex" onClick={onClose}>{en ? "Cancel" : "取消"}</Button>
        {onDiscuss && <Button type="button" variant="outline" disabled={!result} onClick={() => apply(onDiscuss)}>
          <MessageCircle />{en ? "Discuss" : "带入讨论"}
        </Button>}
        <Button type="button" disabled={!result} onClick={() => apply(onApply)}>
          <Check />{applyLabel ?? (en ? "Add to chat" : "带入对话")}
        </Button>
      </div>
    </footer>
  </>;
}
