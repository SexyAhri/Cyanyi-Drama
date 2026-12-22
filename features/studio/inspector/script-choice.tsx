"use client";

import { useState } from "react";
import { ArrowUpToLine, Check, Pencil, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import type { StudioLocale } from "../types";
import { choiceLabel, scriptChoices, setupLabels, type ChoiceKey } from "./script-setup-data";

type Props = {
  locale: StudioLocale;
  field: ChoiceKey;
  item: string;
  chosen: string[];
  full: boolean;
  onPick: () => void;
  onReplace: (value: string) => void;
  onPromote: () => void;
};

export function ScriptChoice({ locale, field, item, chosen, full, onPick, onReplace, onPromote }: Props) {
  const en = locale === "en";
  const index = chosen.indexOf(item);
  const active = index >= 0;
  const custom = active && !Object.hasOwn(scriptChoices[field], item);
  const promote = field === "genres" && index > 0;
  const long = custom && item.length > 16;
  const text = choiceLabel(field, item, locale);
  const label = setupLabels[field][en ? 1 : 0];
  const makePrimary = en ? "Make primary · " + text : "设为主题材 · " + text;
  const remove = (en ? "Remove " : "移除") + label + " " + (index + 1);
  return (
    <div className={cn("inline-flex min-w-0 max-w-full items-center rounded-lg",
      active && !long && "bg-primary/15 text-foreground",
      long && "w-full gap-1 bg-muted/45 pl-3 pr-1.5")}>
      {!long && (
        <button type="button" aria-pressed={active} disabled={!active && full} onClick={onPick}
          className={cn("inline-flex min-h-8 min-w-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-left text-xs leading-5 wrap-anywhere transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 md:text-[13px]",
            active ? "font-medium hover:bg-primary/10" : "bg-muted/65 text-muted-foreground hover:bg-muted hover:text-foreground",
            (custom || promote) && "pr-1.5")}>
          {active && <Check aria-hidden className="size-3.5 shrink-0 text-primary" />}
          {text}
        </button>
      )}
      {custom && <EditChoice item={item} field={field} locale={locale} chosen={chosen} long={long} onReplace={onReplace} />}
      {promote && (
        <Button type="button" variant="ghost" size="icon-sm" aria-label={makePrimary} title={makePrimary}
          className="size-8 text-muted-foreground hover:text-foreground" onClick={onPromote}>
          <ArrowUpToLine className="size-3.5" />
        </Button>
      )}
      {long && (
        <Button type="button" size="icon-sm" variant="ghost" className="text-muted-foreground" aria-label={remove} title={remove} onClick={onPick}>
          <X className="size-3.5" />
        </Button>
      )}
    </div>
  );
}

function EditChoice({ item, chosen, field, locale, long, onReplace }: Pick<Props,
  "item" | "chosen" | "field" | "locale" | "onReplace"> & { long: boolean }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(item);
  const en = locale === "en";
  const title = (en ? "Edit " : "编辑") + setupLabels[field][en ? 1 : 0] + " " + (chosen.indexOf(item) + 1);
  const value = text.trim();
  const normalized = value.toLocaleLowerCase();
  const replacement = Object.keys(scriptChoices[field]).find(key =>
    key === value || choiceLabel(field, key, "en").toLocaleLowerCase() === normalized) ?? value;
  const duplicate = chosen.some(key => key !== item && (key === replacement || key.toLocaleLowerCase() === normalized));
  function save() {
    if (duplicate || !value || value.length > 80) return;
    setOpen(false);
    if (item !== replacement) onReplace(replacement);
  }
  return (
    <Dialog open={open} onOpenChange={next => { setOpen(next); if (next) setText(item); }}>
      <DialogTrigger render={
        <button type="button" title={title} aria-label={title}
          className={cn("group flex min-w-0 items-center gap-2 rounded-md outline-none hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring",
            long ? "flex-1 justify-between py-2 text-left text-[13px] leading-5 wrap-anywhere" : "size-8 justify-center")} />
      }>
        {long && <span>{item}</span>}
        <Pencil className="size-3.5 shrink-0 text-muted-foreground group-hover:text-primary" />
      </DialogTrigger>
      <DialogContent showCloseButton={false} className="gap-3 sm:max-w-md">
        <DialogTitle>{title}</DialogTitle>
        <Textarea aria-label={title} maxLength={80} value={text} className="studio-manuscript min-h-24 resize-y leading-6"
          onChange={event => setText(event.target.value)}
          onKeyDown={event => {
            if (event.key !== "Enter" || event.nativeEvent.isComposing || event.keyCode === 229) return;
            event.preventDefault();
            save();
          }} />
        <div className="flex items-center gap-2">
          <span className={cn("mr-auto text-xs tabular-nums text-muted-foreground", duplicate && "text-destructive")} role="status">
            {duplicate ? en ? "Already selected" : "这项已选过" : text.length + "/80"}
          </span>
          <DialogClose render={<Button type="button" variant="ghost" />}>{en ? "Cancel" : "取消"}</DialogClose>
          <Button type="button" disabled={!value || duplicate || value.length > 80} onClick={save}>{en ? "Done" : "完成"}</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
