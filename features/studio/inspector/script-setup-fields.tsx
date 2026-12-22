"use client";

import { useState } from "react";
import { Check, ChevronDown, Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { storyChoiceLimits, type StorySetup } from "@/lib/studio/production-input";
import { cn } from "@/lib/utils";
import type { StudioLocale } from "../types";
import { ScriptChoice } from "./script-choice";
import { choiceLabel, propLabels, scriptChoices, setupLabels, type ChoiceKey } from "./script-setup-data";

type EditorProps = {
  locale: StudioLocale;
  setup: StorySetup;
  onChange: (patch: Partial<StorySetup>) => void;
};

export function ChoiceField({ field, setup, locale, onChange }: EditorProps & { field: ChoiceKey }) {
  const [expanded, setExpanded] = useState(false);
  const [query, setQuery] = useState("");
  const en = locale === "en";
  const label = setupLabels[field][en ? 1 : 0];
  const options = scriptChoices[field];
  const limit = field in storyChoiceLimits ? storyChoiceLimits[field as keyof typeof storyChoiceLimits] : 1;
  const value = setup[field];
  const chosen = Array.isArray(value) ? value : value ? [value] : [];
  const full = limit > 1 && chosen.length >= limit;
  const search = query.trim().toLocaleLowerCase();
  const pool = [...new Set([...chosen, ...Object.keys(options)])];
  const translated = (key: string) => choiceLabel(field, key, "en");
  const displayed = expanded
    ? pool.filter(item => [item, translated(item)].some(text => text.toLocaleLowerCase().includes(search)))
    : pool.slice(0, Math.max(6, chosen.length + 2));
  const match = pool.find(item => [item, translated(item)].some(text => text.toLocaleLowerCase() === search));

  function pick(item: string) {
    if (!item) return;
    const active = chosen.includes(item);
    if (limit === 1) {
      onChange({ [field]: active ? (field === "structure" ? "自动适配" : undefined) : item });
    } else {
      if (!active && full) return;
      const next = active ? chosen.filter(choice => choice !== item) : [...chosen, item];
      onChange({ [field]: next });
    }
    setQuery("");
  }
  return (
    <section aria-label={label} data-setup-field={field} className="grid min-w-0 gap-2">
      <div className="flex min-w-0 items-center gap-2">
        <h3 className="text-sm font-medium">{label}</h3>
        {limit > 1 && <span className="text-xs text-muted-foreground tabular-nums">{chosen.length}/{limit}</span>}
        {field === "genres" && chosen.length > 1 &&
          <span className="text-xs text-muted-foreground">{en ? "First is primary" : "首项为主题材"}</span>}
        <Button type="button" variant="ghost" size="xs" aria-expanded={expanded}
          aria-label={(expanded ? en ? "Collapse " : "收起" : en ? "More " : "更多") + label}
          className="ml-auto gap-1 px-1.5 text-xs font-normal text-muted-foreground"
          onClick={() => { setExpanded(!expanded); setQuery(""); }}>
          {expanded ? en ? "Less" : "收起" : en ? "More / custom" : "更多 / 自定义"}
          <ChevronDown className={cn("size-3.5", expanded && "rotate-180")} />
        </Button>
      </div>
      {expanded && (
        <div className="flex items-center gap-2">
          <Input type="search" autoComplete="off" aria-label={(en ? "Search or add " : "搜索或添加") + label}
            value={query} maxLength={80} className="h-9 min-w-0 flex-1 text-sm"
            placeholder={en ? "Search or type your own" : "搜索选项，或直接输入自己的设定"}
            onChange={event => setQuery(event.target.value)}
            onKeyDown={event => {
              if (event.key !== "Enter" || event.nativeEvent.isComposing || event.keyCode === 229) return;
              event.preventDefault();
              if (search && !full && !chosen.includes(match ?? "")) pick(match ?? query.trim());
            }} />
          <Button type="button" size="sm" variant="outline" disabled={!search || full || chosen.includes(match ?? "")}
            onClick={() => pick(match ?? query.trim())}>
            <Plus />{en ? "Add" : "添加"}
          </Button>
        </div>
      )}
      <div className="flex min-w-0 flex-wrap gap-1.5">
        {displayed.map(item => (
          <ScriptChoice key={item} {...{ item, chosen, full, field, locale }} onPick={() => pick(item)}
            onReplace={replacement => {
              onChange({ [field]: limit === 1 ? replacement : chosen.map(key => key === item ? replacement : key) });
              setQuery("");
            }}
            onPromote={() => {
              onChange({ genres: [item, ...chosen.filter(key => key !== item)] });
              setQuery("");
            }} />
        ))}
        {full && expanded && (
          <button type="button" className="flex items-center gap-1 px-1 text-xs text-muted-foreground underline-offset-4 hover:underline"
            onClick={() => { onChange({ [field]: [] }); setQuery(""); }}><X className="size-3.5" />{en ? "Clear group" : "清空此组"}</button>
        )}
      </div>
      {expanded && full && <p role="status" className="text-xs text-muted-foreground">
        {en ? "Remove a selection to add another." : "已选满，点选中项可移除。"}
      </p>}
    </section>
  );
}

export function StoryFields({ page, ...editor }: EditorProps & { page: "story" | "narrative" }) {
  const { setup, locale, onChange } = editor;
  const en = locale === "en";
  const story = page === "story";
  const keys: ChoiceKey[] = story ? ["genres", "eras", "characters", "hooks", "audience"]
    : ["tone", "pacing", "pointOfView", "ending"];
  const text = story ? setup.storyIdea : setup.creativeNotes ?? "";
  const maxLength = story ? 4000 : 1200;
  const title = story ? en ? "Story idea" : "故事创意" : en ? "Creative notes" : "创作要求";
  const input = (
    <label className="grid min-w-0 gap-2 text-sm font-medium">
      <span className="flex items-center justify-between gap-2">
        {title}
        <span aria-hidden className="text-xs font-normal text-muted-foreground tabular-nums">{text.length}/{maxLength}</span>
      </span>
      <Textarea aria-label={title} value={text} maxLength={maxLength}
        className="studio-manuscript max-h-56 min-h-24 resize-y px-3.5 py-2.5 text-sm leading-6 font-normal field-sizing-fixed"
        placeholder={story ? en ? "Who wants what? What stands in the way?" : "主角想得到什么？谁在阻止，代价是什么？"
          : en ? "World rules, relationship boundaries, lines to keep or avoid…" : "必须保留的世界规则、人物关系、伏笔和不希望出现的情节…"}
        onChange={event => onChange(story ? { storyIdea: event.target.value } : { creativeNotes: event.target.value || undefined })} />
    </label>
  );
  return <>
    {story && input}
    {keys.map(key => <ChoiceField key={key} field={key} {...editor} />)}
    {!story && input}
  </>;
}

const numericFields = {
  episodeCount: ["集数", "Episodes", 100],
  targetDurationSeconds: ["单集时长（秒）", "Seconds per episode", 3600],
  sceneCount: ["首集场次", "Scenes in episode 1", 100],
  characterCount: ["角色总数", "Total characters", 100],
  locationCount: ["地点总数", "Total locations", 100],
} as const;

type NumericKey = keyof typeof numericFields;
export type SetupNumbers = Record<NumericKey, string>;

export function readSetupNumbers(setup: StorySetup): SetupNumbers {
  const limits = setup.productionConstraints;
  return {
    episodeCount: String(setup.episodeCount), targetDurationSeconds: String(limits?.targetDurationSeconds ?? ""),
    sceneCount: String(limits?.sceneCount ?? ""), characterCount: String(limits?.characterCount ?? ""),
    locationCount: String(limits?.locationCount ?? ""),
  };
}

export function validSetupNumber(field: NumericKey, value: string) {
  if (field !== "episodeCount" && !value) return true;
  return /^\d+$/.test(value) && Number(value) >= 1 && Number(value) <= numericFields[field][2];
}

export function applySetupNumbers(setup: StorySetup, values: SetupNumbers): StorySetup | null {
  const constraints = { ...setup.productionConstraints };
  for (const key of Object.keys(numericFields) as NumericKey[]) {
    if (!validSetupNumber(key, values[key])) return null;
    if (key === "episodeCount") continue;
    if (values[key]) constraints[key] = Number(values[key]);
    else delete constraints[key];
  }
  return { ...setup, episodeCount: Number(values.episodeCount),
    productionConstraints: Object.keys(constraints).length ? constraints : undefined };
}

export function FormatFields({ values, onNumbers, projectSeconds, ...editor }: EditorProps & {
  values: SetupNumbers;
  onNumbers: (numbers: SetupNumbers) => void;
  projectSeconds: number;
}) {
  const { setup, locale, onChange } = editor;
  const en = locale === "en";
  const constraints = setup.productionConstraints;
  function field(key: NumericKey) {
    const value = values[key];
    const [zh, english, max] = numericFields[key];
    const valid = validSetupNumber(key, value);
    const hint = key === "targetDurationSeconds" ? (en ? "Project · " : "项目 · ") + projectSeconds : en ? "Auto" : "按故事";
    return (
      <label className="grid min-w-0 content-start gap-2 text-sm font-medium">
        <span>{en ? english : zh}</span>
        <Input type="text" inputMode="numeric" autoComplete="off" aria-label={en ? english : zh}
          aria-invalid={!valid} placeholder={hint} value={value}
          className="h-10 bg-background/60 text-sm font-normal tabular-nums"
          onChange={event => onNumbers({ ...values, [key]: event.target.value })} />
        {!valid && <span role="alert" className="text-xs font-normal text-destructive">{en ? "Whole number 1–" : "请输入整数 1–"}{max}</span>}
      </label>
    );
  }
  return <>
    <div className="grid grid-cols-2 gap-3">
      {field("episodeCount")}{field("targetDurationSeconds")}
    </div>
    <ChoiceField field="structure" {...editor} />
    <div className="grid gap-3 sm:grid-cols-3">
      {field("sceneCount")}{field("characterCount")}{field("locationCount")}
      <p className="text-xs leading-5 text-muted-foreground sm:col-span-3">
        {en ? "Entered counts are exact. Scene count applies to episode 1. Leave blank to follow the story."
          : "填写数量后按确切值校验。场次仅限首集，留空按故事需要安排。"}
      </p>
    </div>
    <section aria-label={en ? "Prop management" : "道具管理"} className="grid gap-2">
      <h3 className="text-sm font-medium">{en ? "Prop management" : "道具管理"}</h3>
      <div className="flex flex-wrap gap-1.5">
        {(Object.keys(propLabels) as Array<keyof typeof propLabels>).map(key => {
          const active = constraints?.propPolicy === key;
          return <Button key={key} type="button" variant={active ? "default" : "secondary"} aria-pressed={active}
            size="sm" onClick={() => {
              const next = { ...constraints };
              if (active) delete next.propPolicy;
              else next.propPolicy = key;
              onChange({ productionConstraints: next });
            }}>{active && <Check />}{propLabels[key][en ? 1 : 0]}</Button>;
        })}
      </div>
    </section>
  </>;
}
