"use client";

import Image from "next/image";
import Link from "next/link";
import { useState, type CSSProperties } from "react";
import { BookOpen, ChevronLeft, ChevronRight, Clapperboard, RefreshCw } from "lucide-react";

import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { getProjectArtStyleLabel } from "@/lib/projects/art-style";
import { createProjectHref } from "@/lib/projects/creation-intent";
import { cn } from "@/lib/utils";
import { filmFilters, styleFilters, getCollection, storyRow, type Filter, type Story } from "./stories";
import css from "./theater.module.css";

function CreateWithStyle({ story }: { story: Story }) {
  return (
    <Link className={cn(buttonVariants({ size: "lg" }), css.create)}
      href={createProjectHref(story.style)} prefetch={false}>
      <Clapperboard aria-hidden />用此画风创作
    </Link>
  );
}

function ReadScript({ story }: { story: Story }) {
  return (
    <Dialog>
      <DialogTrigger render={<Button variant="outline" size="lg" className={css.read} />}>
        <BookOpen aria-hidden />读剧本
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto bg-popover p-5 sm:max-w-lg">
        <DialogTitle className="pr-6 text-lg">{story.title} · 第一场</DialogTitle>
        <Image src={`/theater/${story.style}.webp`} alt="" unoptimized width={1672} height={941}
          className="aspect-[2.35] w-full rounded-lg object-cover object-[50%_32%]" />
        <div className="grid gap-2.5 leading-6">
          <p className="font-semibold text-primary">{story.scene}</p>
          {story.script.map(line => <p key={line}>{line}</p>)}
        </div>
        <div className="flex justify-end"><CreateWithStyle story={story} /></div>
      </DialogContent>
    </Dialog>
  );
}

function Spotlight({ story, index, count, move }: {
  story: Story;
  index: number;
  count: number;
  move?: (direction: number) => void;
}) {
  const start = story.focus <= 42 ? 32 : story.focus > 60 ? 16 : 23;
  const position = {
    "--start": start + "%",
    "--focus": story.focus + "%",
    "--portrait": story.style === "cyberpunk-sci-fi" ? "44%" : story.focus + "%",
  } as CSSProperties;

  return (
    <div className={css.hero} style={position}>
      <div className={css.art}>
        <Image fill priority unoptimized src={`/theater/${story.style}.webp`} alt=""
          className={css.cover} style={{ backgroundImage: `url("/art-styles/${story.style}.webp")` }} />
      </div>
      <div className={css.copy}>
        <div aria-live="polite" aria-atomic="true">
          <div className={css.meta}>
            <span>{story.genre}</span>{getProjectArtStyleLabel(story.style, "zh")}
          </div>
          <h2 className={css.title}>{story.title}</h2>
          <p className={css.hook}>{story.hook}</p>
        </div>
        <div className={css.actions}>
          <CreateWithStyle story={story} />
          <ReadScript story={story} />
        </div>
      </div>
      {move && (
        <div className={css.paging}>
          <Button size="icon" variant="ghost" aria-label="上一部" onClick={() => move(-1)}>
            <ChevronLeft />
          </Button>
          <span>{String(index + 1).padStart(2, "0")} / {count}</span>
          <Button size="icon" variant="ghost" aria-label="下一部" onClick={() => move(1)}>
            <ChevronRight />
          </Button>
        </div>
      )}
    </div>
  );
}

export function Theater({ gallery }: { gallery: boolean }) {
  const filters = gallery ? styleFilters : filmFilters;
  const [filter, setFilter] = useState<Filter>(filters[0]);
  const [offset, setOffset] = useState(gallery ? 0 : 1);
  const [index, setIndex] = useState(0);
  const collection = getCollection(filter);
  const story = collection[index];
  const row = storyRow(collection, offset);

  function switchCategory(next: Filter) {
    setFilter(next);
    setIndex(0);
    setOffset(next === "精选" ? 1 : 0);
  }

  function nextRow() {
    const next = (offset + row.length) % collection.length;
    setOffset(next);
    if (gallery) setIndex(next);
  }

  function move(step: number) {
    const next = (index + step + collection.length) % collection.length;
    setIndex(next);
    if (!row.includes(collection[next])) setOffset(next);
  }

  return (
    <section aria-label={gallery ? "画风片库" : "首映剧场"}
      className={gallery ? css.gallery : css.cinema}>
      <Spotlight story={story} index={index} count={collection.length} move={gallery ? undefined : move} />
      <div className={css.shelf}>
        <div className={css.toolbar}>
          <h2>{gallery ? "画风片库" : "灵感片单"}</h2>
          <div role="group" aria-label={gallery ? "画风分类" : "题材分类"} className={css.genres}>
            {filters.map(label => (
              <Button key={label} variant="ghost" size="sm" aria-pressed={filter === label}
                onClick={() => switchCategory(label)}>{label}</Button>
            ))}
          </div>
          {collection.length > row.length && (
            <Button variant="ghost" size="sm" aria-label="换一组" className={css.more} onClick={nextRow}>
              <RefreshCw /><span>换一组</span>
            </Button>
          )}
        </div>
        <div className={css.tiles}>
          {row.map(entry => {
            const label = getProjectArtStyleLabel(entry.style, "zh");
            return (
              <button key={entry.style} type="button" className={css.tile}
                aria-pressed={entry === story} aria-label={entry.title + "，" + label}
                onClick={() => setIndex(collection.indexOf(entry))}>
                <span className={css.photo}>
                  <Image alt="" fill unoptimized src={`/art-styles/${entry.style}.webp`}
                    style={{ objectPosition: entry.focus + "% center" }} />
                  {!gallery && <span className={css.lettering}>{entry.title}</span>}
                </span>
                <span className={css.caption}>
                  <span>{label}</span>
                  {gallery && <small>{entry.title}</small>}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </section>
  );
}
