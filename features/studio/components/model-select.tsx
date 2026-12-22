"use client";

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { useContext, useState } from "react";
import { StudioLocaleContext } from "../hooks/use-studio-locale";
import { ModelChoiceLabel } from "@/components/model-choice-label";
import { modelOptionHint, modelQuoteHint } from "@/lib/model-catalog/quote-hints";
import { Button } from "@/components/ui/button";
import { groupCatalogChoices } from "@/lib/model-catalog/choices";

import type { StudioModelOption } from "../types";

export function ModelSelect({
  ariaLabel,
  className,
  disabled,
  models,
  onChange,
  placeholder,
  showChannelInTrigger = false,
  size = "default",
  value,
}: {
  ariaLabel?: string;
  className?: string;
  disabled?: boolean;
  models: StudioModelOption[];
  onChange: (value: string) => void;
  placeholder: string;
  showChannelInTrigger?: boolean;
  size?: "sm" | "default";
  value: string;
}) {
  const en = useContext(StudioLocaleContext) === "en";
  const [fixedChannel, setFixedChannel] = useState(false);
  const grouped = groupCatalogChoices(models, value);
  const choices = fixedChannel ? models : grouped;
  const selected = models.find((model) => model.id === value);
  const selectedName = selected ? getStudioModelName(selected) : "";
  const hint = selected && modelOptionHint(selected, en, selected.priceCapability);
  const quote = selected && modelQuoteHint(selected, en, selected.priceCapability);
  const caption = [
    selectedName,
    showChannelInTrigger && selected?.channelName.trim(),
    selected?.channelGroup?.id && selected.channelGroup.name + " " + selected.channelGroup.multiplier + "×",
  ].filter(Boolean).join(" · ");
  const showQuote = !!quote && size === "default" && !className;
  const emptyLabel = !selected && models.length && !value
    ? en ? "Choose a model" : "请选择可用模型" : placeholder;
  return (
    <div className={cn("flex min-w-0 w-full items-center gap-1", className)}>
      <Select
        disabled={disabled || !models.length}
        onValueChange={next => next && onChange(next)}
        value={selected?.id ?? null}
      >
        <SelectTrigger
          aria-label={ariaLabel ?? placeholder}
          title={selected ? [selectedName, hint].filter(Boolean).join(" · ") : placeholder}
          className={cn("min-w-0 flex-1", showQuote && "h-auto! py-1.5", className)}
          size={size}
        >
          <SelectValue className="min-w-0 flex-1 text-left">
            <span className="grid min-w-0 flex-1 gap-0.5">
              <span className="truncate">{selected ? caption : emptyLabel}</span>
              {showQuote && <span className="truncate text-xs text-muted-foreground tabular-nums">{quote}</span>}
            </span>
          </SelectValue>
        </SelectTrigger>
        <SelectContent align="start" className="min-w-[min(19rem,calc(100vw-1rem))]">
          {choices.map(model => (
            <SelectItem key={model.id} value={model.id} label={getStudioModelName(model)}>
              <ModelChoiceLabel model={model} name={getStudioModelName(model)} en={en} capability={model.priceCapability} />
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {grouped.length < models.length && <Button type="button" size="sm" variant="ghost" aria-pressed={fixedChannel}
        onClick={() => setFixedChannel(current => !current)}
        title={fixedChannel ? en ? "Group models" : "按统一模型聚合" : en ? "Show all channels" : "显示全部渠道以固定选择"}>
        {fixedChannel ? en ? "Models" : "按模型" : en ? "Channels" : "指定渠道"}
      </Button>}
    </div>
  );
}

export function ModelPriceLine({ model, en }: { model?: StudioModelOption; en: boolean }) {
  const quote = model && modelQuoteHint(model, en, model.priceCapability);
  if (!model || !quote) return null;
  return (
    <p className="truncate px-1 text-[11px] leading-4 text-muted-foreground tabular-nums"
      title={modelOptionHint(model, en, model.priceCapability)}>
      {quote}
    </p>
  );
}

export function getStudioModelName(model: StudioModelOption) {
  let name = model.catalogModel?.name.trim() || model.name.trim();
  const channel = model.channelName.trim();
  const suffix = channel ? ` · ${channel}` : "";
  while (suffix && name.endsWith(suffix)) {
    name = name.slice(0, -suffix.length).trimEnd();
  }
  return name || model.modelId;
}

export function getStudioModelLabel(model: StudioModelOption) {
  return [getStudioModelName(model), model.channelName.trim()].filter(Boolean).join(" · ");
}
