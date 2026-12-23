"use client";

import { useState } from "react";
import { AtSign, Hash, History, RotateCcw, TextCursorInput, TextQuote } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import type { VideoPromptOptions } from "@/lib/media/video-prompt-options";
import type { VideoPromptMention } from "@/lib/media/video-prompt-mentions";
import { useStudioConfirmation } from "../components/use-studio-confirmation";
import { PromptText } from "../writing/script-editor";
import type { StudioLocale } from "../types";
import { readPromptHistory, type PromptStyle, type PromptVersion } from "./shot-prompt-history";

export const promptToolText = {
  "zh-CN": {
    style: "视频提示词格式", auto: "自动格式", narrative: "连续叙事", timeline: "精确时间轴",
    redesign: "自定义生成", refine: "局部优化", shorten: "精简", history: "历史版本",
    original: "原提示词", manual: "手动保存", ai: "AI 设计", draft: "草稿",
    restore: "恢复为草稿", cancel: "取消", historyHint: "本机保留最近 12 个版本，恢复后需手动保存。",
    restoreTitle: "替换未保存的草稿？", restoreBody: "当前草稿将存入本机历史，已保存的提示词保持不变。",
    empty: "保存提示词后，可在此查看本机记录。",
    select: "先在提示词中选中要修改的文字，再点击局部优化。",
    storageError: "浏览器无法保存本机记录。", styleError: "浏览器无法记住此模式，仅在当前镜头生效。",
  },
  en: {
    style: "Video prompt format", auto: "Auto format", narrative: "Narrative", timeline: "Precise timeline",
    redesign: "Custom generation", refine: "Refine selection", shorten: "Shorten", history: "History",
    original: "Original", manual: "Manual save", ai: "AI design", draft: "Draft",
    restore: "Restore as draft", cancel: "Cancel", historyHint: "This browser keeps 12 versions. Save the restored draft to apply it.",
    restoreTitle: "Replace your unsaved draft?", restoreBody: "Your draft will be kept in local history. The saved prompt will stay unchanged.",
    empty: "Save a prompt to start keeping versions on this device.",
    select: "Select the words you want to change in the prompt first.",
    storageError: "This browser could not save the local history.", styleError: "This browser could not remember your choice. It applies to this shot only.",
  },
};

export function VideoPromptStyle({ locale, style, onChange, disabled }: {
  locale: StudioLocale;
  style: PromptStyle;
  onChange: (style: PromptStyle) => void;
  disabled: boolean;
}) {
  const text = promptToolText[locale];
  return <Select value={style} disabled={disabled} onValueChange={value => value && onChange(value)}>
    <SelectTrigger size="sm" aria-label={text.style} className="w-fit text-xs">
      <SelectValue>{text[style]}</SelectValue>
    </SelectTrigger>
    <SelectContent align="end">
      {(["auto", "narrative", "timeline"] as const).map(id =>
        <SelectItem key={id} value={id}>{text[id]}</SelectItem>)}
    </SelectContent>
  </Select>;
}

export function PromptReferences({ locale, mentions, disabled, onInsert }: {
  locale: StudioLocale;
  mentions: VideoPromptMention[];
  disabled: boolean;
  onInsert: (mention: VideoPromptMention) => void;
}) {
  const en = locale === "en";
  const kinds = en ? { character: "Character", location: "Location", prop: "Prop", voice: "Voice" }
    : { character: "角色", location: "场景", prop: "道具", voice: "音色" };
  return <>
    {([false, true] as const).map(voice => {
      const choices = mentions.filter(mention => (mention.kind === "voice") === voice);
      const Icon = voice ? Hash : AtSign;
      const label = voice ? en ? "Voice reference" : "引用音色" : en ? "Asset reference" : "引用素材";
      if (!choices.length) return null;
      return <DropdownMenu key={label}>
        <DropdownMenuTrigger render={<Button type="button" size="sm" variant="ghost" className="h-8 px-1.5 text-xs" disabled={disabled} />}>
          <Icon />{label}
        </DropdownMenuTrigger>
        <DropdownMenuContent className="w-max max-w-[min(20rem,calc(100vw-2rem))]">
          {choices.map(mention => <DropdownMenuItem key={mention.kind + mention.name} onClick={() => onInsert(mention)}>
            <span className="wrap-anywhere">{mention.name}</span>
            <span className="ml-auto shrink-0 text-xs text-muted-foreground">{kinds[mention.kind]}</span>
          </DropdownMenuItem>)}
        </DropdownMenuContent>
      </DropdownMenu>;
    })}
  </>;
}

export function PromptEditTools({
  locale, disabled, historyKey, prompt, dirty, hasSelection, referenceTools, onOpen, onRestore,
}: {
  locale: StudioLocale;
  disabled: boolean;
  historyKey: string;
  prompt: string;
  dirty: boolean;
  hasSelection: boolean;
  referenceTools?: React.ReactNode;
  onOpen: (operation: VideoPromptOptions["operation"]) => void;
  onRestore: (value: string) => boolean;
}) {
  const text = promptToolText[locale];
  const [open, setOpen] = useState(false);
  const [versions, setVersions] = useState<PromptVersion[]>([]);
  const [index, setIndex] = useState(0);
  const current = versions[index];
  const { confirm, confirmationDialog } = useStudioConfirmation(locale);

  async function restore() {
    if (!current || current.value === prompt) return;
    if (dirty && !await confirm({ title: text.restoreTitle, description: text.restoreBody, confirmLabel: text.restore })) return;
    if (onRestore(current.value)) setOpen(false);
  }

  return <div className="flex min-w-0 flex-wrap items-center gap-x-1 gap-y-1">
    {referenceTools}
    {([
      ["redesign", RotateCcw], ["refine", TextCursorInput], ["shorten", TextQuote],
    ] as const).map(([operation, Icon]) => (
      <Button key={operation} variant={operation === "refine" && hasSelection ? "secondary" : "ghost"}
        className="h-8 px-1.5 text-xs @min-[46rem]:px-2" size="sm" type="button"
        title={operation === "refine" && !hasSelection ? text.select : undefined}
        disabled={disabled || (operation !== "redesign" && !prompt.trim())} onClick={() => onOpen(operation)}>
        <Icon className="hidden @min-[46rem]:block" />{text[operation]}
      </Button>
    ))}
    <Dialog open={open} onOpenChange={next => {
      if (next) {
        const entries = readPromptHistory(historyKey);
        setVersions(entries);
        setIndex(Math.max(0, entries.findIndex(item => item.value !== prompt)));
      }
      setOpen(next);
    }}>
      <DialogTrigger render={<Button variant="ghost" className="ml-auto h-8 px-1.5 text-xs" size="sm" type="button" disabled={disabled} />}>
        <History />{text.history}
      </DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-2rem)] min-w-0 grid-cols-[minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)_auto] sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{text.history}</DialogTitle>
          <DialogDescription>{text.historyHint}</DialogDescription>
        </DialogHeader>
        {current ? <div className="grid min-h-0 min-w-0 grid-cols-[minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)] gap-3">
          <Select value={String(index)} onValueChange={next => setIndex(Number(next))}>
            <SelectTrigger className="w-full" aria-label={text.history}>
              <SelectValue>{text[current.source]} · {new Date(current.at).toLocaleString(locale)}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {versions.map((entry, i) => <SelectItem key={i} value={String(i)}>
                {text[entry.source]} · {new Date(entry.at).toLocaleString(locale)}
              </SelectItem>)}
            </SelectContent>
          </Select>
          <div className="max-h-[50dvh] min-h-0 overflow-y-auto rounded-md border bg-muted/30 p-3 text-sm leading-6 whitespace-pre-wrap wrap-anywhere">
            <PromptText value={current.value} />
          </div>
        </div> : <p className="py-5 text-sm text-muted-foreground">{text.empty}</p>}
        <DialogFooter className="flex-row flex-wrap justify-end">
          <Button variant="outline" type="button" onClick={() => setOpen(false)}>{text.cancel}</Button>
          <Button type="button" disabled={disabled || !current || current.value === prompt} onClick={() => void restore()}>{text.restore}</Button>
        </DialogFooter>
        {confirmationDialog}
      </DialogContent>
    </Dialog>
  </div>;
}
