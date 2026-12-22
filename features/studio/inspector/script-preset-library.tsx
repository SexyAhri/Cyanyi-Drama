"use client";

import { useState } from "react";
import { BookOpen, Check, Search } from "lucide-react";
import { Carousel, CarouselContent, CarouselItem, CarouselNext, CarouselPrevious } from "@/components/ui/carousel";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { PROJECT_ART_STYLES, getProjectArtStyleLabel } from "@/lib/projects/art-style";
import type { StudioLocale } from "../types";
import { SCRIPT_TRENDING_TOPICS, choiceLabel } from "./script-setup-data";

export type ScriptInspiration = (typeof SCRIPT_TRENDING_TOPICS)[number];

// Start the compact rail with contrasting genres, then include the rest of the library.
const covers = ["eastern-fantasy-3d", "retro-hong-kong-cinema", "realistic", "cyberpunk-sci-fi", "stylized-3d"];
const featuredIdeas = [
  ...covers.flatMap(image => SCRIPT_TRENDING_TOPICS.filter(item => item.image === image)),
  ...SCRIPT_TRENDING_TOPICS.filter(item => !covers.includes(item.image)),
];

export function OriginalStoryIdeas({ locale, onPick }: {
  locale: StudioLocale;
  onPick: (topic: ScriptInspiration) => void;
}) {
  const en = locale === "en";
  const control = "z-10 size-8 border-0 bg-background/90 shadow-md hover:bg-background disabled:invisible";
  return (
    <Carousel className="@container order-last min-w-0 basis-full" aria-label={en ? "Story inspiration" : "故事灵感"}
      opts={{ align: "start", slidesToScroll: "auto", breakpoints: { "(prefers-reduced-motion: reduce)": { duration: 0 } } }}>
      <CarouselContent data-story-ideas className="ml-0">
        {featuredIdeas.map(item => (
          <CarouselItem key={item.title} className="basis-1/2 px-1.25 @min-[26rem]:basis-1/3 @min-[39rem]:basis-1/4 @min-[52rem]:basis-1/5">
            <button type="button" title={en ? item.ideaEn : item.idea} onClick={() => onPick(item)}
              className="group relative isolate block aspect-video w-full overflow-hidden rounded-xl bg-muted text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={"/art-styles/" + item.image + ".webp"} width={512} height={288} loading="lazy" alt=""
                className="absolute inset-0 -z-20 size-full object-cover motion-safe:transition-transform motion-safe:group-hover:scale-105" />
              <span className="absolute inset-0 -z-10 bg-linear-to-t from-black/85 via-black/5 to-transparent" />
              <span className="absolute inset-x-2.5 bottom-2 truncate text-xs font-medium text-white">{en ? item.titleEn : item.title}</span>
            </button>
          </CarouselItem>
        ))}
      </CarouselContent>
      <CarouselPrevious type="button" className={cn(control, "left-1")} aria-label={en ? "Previous ideas" : "上一组灵感"} />
      <CarouselNext type="button" className={cn(control, "right-1")} aria-label={en ? "Next ideas" : "下一组灵感"} />
    </Carousel>
  );
}

export function ProjectLook({ artStyle, locale }: { artStyle: string; locale: StudioLocale }) {
  const known = PROJECT_ART_STYLES.some(style => style.id === artStyle);
  const text = getProjectArtStyleLabel(artStyle, locale === "en" ? "en" : "zh");
  return (
    <span className="inline-flex min-w-0 items-center gap-2 text-xs" title={text}>
      {known && (
        /* eslint-disable-next-line @next/next/no-img-element */
        <img width={64} height={36} className="h-8 w-12 shrink-0 rounded-md object-cover sm:h-9 sm:w-16" alt=""
          src={"/art-styles/" + artStyle + ".webp"} />
      )}
      <span className="grid min-w-0 gap-0.5">
        <span className="text-[10px] text-muted-foreground">{locale === "en" ? "Project style" : "项目画风"}</span>
        <span className="truncate font-medium">{text}</span>
      </span>
    </span>
  );
}

export function ScriptPresetLibrary({ selected, locale, onPick }: {
  selected?: ScriptInspiration;
  locale: StudioLocale;
  onPick: (topic: ScriptInspiration) => void;
}) {
  const [query, setQuery] = useState("");
  const en = locale === "en";
  const search = query.trim().toLocaleLowerCase();
  const filtered = SCRIPT_TRENDING_TOPICS.filter(item =>
    [item.title, item.titleEn, item.idea, item.ideaEn, ...item.settings.genres, ...item.settings.hooks,
      ...item.settings.genres.map(value => choiceLabel("genres", value, "en")),
      ...item.settings.hooks.map(value => choiceLabel("hooks", value, "en"))]
      .some(value => value.toLocaleLowerCase().includes(search)));
  const placeholder = en ? "Search ideas" : "搜索灵感";
  return (
    <aside aria-label={en ? "Inspiration library" : "灵感库"}
      className="flex min-h-0 min-w-0 flex-col gap-2.5 bg-muted/35 px-3.5 py-3 md:gap-4 md:px-4 md:py-4 xl:px-5">
      <div className="flex min-w-0 items-center gap-3">
        <h3 className="flex items-center gap-1.5 text-sm font-medium">
          <BookOpen className="hidden size-4 lg:block" />{en ? "Ideas" : "灵感库"}
        </h3>
        <label className="relative ml-auto w-40 min-w-0 max-w-[73%]">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input aria-label={placeholder} placeholder={placeholder} type="search"
            className="h-8 bg-background/60 pl-8 text-xs shadow-none md:text-xs"
            value={query} onChange={event => setQuery(event.target.value)} />
        </label>
      </div>
      <div key={search} data-setup-presets
        className="-mx-1 flex min-h-0 shrink-0 snap-x gap-2.5 overflow-x-auto overscroll-contain p-1 md:grid md:flex-1 md:auto-rows-min md:grid-cols-2 md:gap-x-3 md:gap-y-4 md:overflow-x-hidden md:overflow-y-auto">
        {filtered.map(item => {
          const active = selected === item;
          const title = en ? item.titleEn : item.title;
          return (
            <button type="button" key={item.title} aria-pressed={active} aria-label={title}
              title={en ? item.ideaEn : item.idea} onClick={() => onPick(item)}
              className="group relative w-[7.75rem] min-w-0 shrink-0 snap-start rounded-lg text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background md:w-full">
              <span className={cn("relative block aspect-video overflow-hidden rounded-lg bg-muted",
                active && "ring-2 ring-primary ring-offset-2 ring-offset-background")}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={"/art-styles/" + item.image + ".webp"} width={512} height={288} alt=""
                  className="size-full object-cover motion-safe:transition-transform motion-safe:duration-200 motion-safe:group-hover:scale-105" />
                {active && <span className="absolute top-1.5 right-1.5 rounded-full bg-primary p-1 text-primary-foreground"><Check className="size-3" /></span>}
              </span>
              <span className={cn("mt-1.5 block truncate text-xs leading-5 font-medium", !active && "text-muted-foreground group-hover:text-foreground")}>
                {title}
              </span>
            </button>
          );
        })}
        {!filtered.length && <span role="status" className="col-span-2 py-4 text-xs text-muted-foreground">{en ? "No matching ideas" : "没有匹配的灵感"}</span>}
      </div>
    </aside>
  );
}
