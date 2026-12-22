"use client";

import { useState, type ReactElement } from "react";
import { Check, Pencil, Search, X } from "lucide-react";

import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import {
  buildCustomProjectArtStyle,
  getCustomProjectArtStyleDescription,
  isCustomProjectArtStyle,
  MAX_CUSTOM_PROJECT_ART_STYLE_LENGTH,
  PROJECT_ART_STYLES,
  type ProjectArtStyleLocale,
} from "@/lib/projects/art-style";

export function ProjectArtStylePicker({
  locale,
  onChange,
  trigger,
  value,
}: {
  locale: ProjectArtStyleLocale;
  onChange: (value: string) => void;
  trigger: ReactElement;
  value: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [customDraft, setCustomDraft] = useState("");
  const [editingCustom, setEditingCustom] = useState(false);
  const en = locale === "en";
  const customSelected = isCustomProjectArtStyle(value);
  const customLabel = en ? "Custom" : "自定义";
  const searchLabel = en ? "Search art styles" : "搜索画风";
  const search = query.trim().toLocaleLowerCase();
  const styles = PROJECT_ART_STYLES.filter(style =>
    [style.label.zh, style.label.en, style.direction[en ? "en" : "zh"]]
      .some(text => text.toLocaleLowerCase().includes(search)),
  );

  function choose(style: string) {
    onChange(style);
    setOpen(false);
  }

  return (
    <Dialog
      open={open}
      onOpenChange={nextOpen => {
        if (nextOpen) {
          setQuery("");
          setEditingCustom(customSelected);
          setCustomDraft(getCustomProjectArtStyleDescription(value));
        }
        setOpen(nextOpen);
      }}
    >
      <DialogTrigger render={trigger} />
      <DialogContent showCloseButton={false}
        className="flex h-[min(48rem,calc(100dvh-2rem))] min-h-0 w-[calc(100%-1.5rem)] max-w-[58rem] flex-col gap-3 overflow-hidden bg-[var(--canvas)] p-3 sm:max-w-[58rem] sm:gap-4 sm:p-5 2xl:h-[min(54rem,calc(100dvh-2rem))] 2xl:max-w-[84rem]">
        <div className="flex shrink-0 flex-wrap items-center gap-2 sm:gap-4">
          <DialogTitle className="mr-auto text-base">{en ? "Art style" : "画风"}</DialogTitle>
          <label className="relative order-last w-full sm:order-none sm:w-64">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              type="search"
              aria-label={searchLabel}
              className="h-9 pl-9"
              onChange={event => setQuery(event.target.value)}
              placeholder={searchLabel}
              value={query}
            />
          </label>
          <Button
            type="button" size="sm" className="h-8"
            variant={editingCustom || customSelected ? "secondary" : "ghost"}
            aria-expanded={editingCustom}
            onClick={() => setEditingCustom(open => !open)}
          >
            {customSelected ? <Check /> : <Pencil />}{customLabel}
          </Button>
          <DialogClose render={<Button type="button" variant="ghost" size="icon-sm" />}
            aria-label={en ? "Close" : "关闭"}>
            <X />
          </DialogClose>
        </div>
        {editingCustom && (
          <div className="grid shrink-0 gap-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
            <label className="grid min-w-0 gap-1.5 text-xs font-medium">
              {en ? "Custom visual direction" : "自定义画风描述"}
              <Textarea
                className="h-20 max-h-[22dvh] min-h-12 resize-y text-sm leading-5"
                maxLength={MAX_CUSTOM_PROJECT_ART_STYLE_LENGTH}
                onChange={event => setCustomDraft(event.target.value)}
                placeholder={en ? "Describe the style, palette, materials and lighting." : "描述渲染风格、配色、材质与光线"}
                value={customDraft}
              />
            </label>
            <Button type="button" disabled={!customDraft.trim()}
              onClick={() => choose(buildCustomProjectArtStyle(customDraft))}>
              {en ? "Use custom style" : "使用自定义画风"}
            </Button>
          </div>
        )}
        <div key={search} data-art-style-grid
          className="grid min-h-0 flex-1 grid-cols-2 content-start items-start gap-3 overflow-y-auto overscroll-contain p-1 sm:grid-cols-3 md:grid-cols-4 md:gap-4 2xl:grid-cols-6">
          {styles.map(style => (
            <StyleCard
              key={style.id}
              active={value === style.id}
              label={style.label[en ? "en" : "zh"]}
              preview={`/art-styles/${style.id}.webp`}
              onClick={() => choose(style.id)}
            />
          ))}
          {!styles.length && (
            <p role="status" className="col-span-full py-8 text-center text-sm text-muted-foreground">
              {en ? "No matching styles" : "没有找到匹配的画风"}
            </p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function StyleCard({
  active, label, onClick, preview,
}: {
  active: boolean;
  label: string;
  onClick: () => void;
  preview: string;
}) {
  return (
    <button type="button" aria-pressed={active} onClick={onClick}
      className="group min-w-0 rounded-lg text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--canvas)]">
      <span className={cn(
        "relative block aspect-video overflow-hidden rounded-lg bg-muted",
        active && "ring-2 ring-primary ring-offset-2 ring-offset-[var(--canvas)]",
      )}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={preview} width={512} height={288} alt="" loading="lazy" decoding="async"
          className="size-full object-cover motion-safe:transition-transform motion-safe:duration-200 motion-safe:group-hover:scale-105" />
        {active && (
          <span className="absolute top-2 right-2 rounded-full bg-primary p-1 text-primary-foreground">
            <Check className="size-3.5" />
          </span>
        )}
      </span>
      <span className="mt-2 block px-0.5 text-xs leading-5 font-medium wrap-anywhere sm:text-sm">{label}</span>
    </button>
  );
}
