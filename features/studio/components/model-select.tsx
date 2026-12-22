"use client";

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { useState } from "react";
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
  const [fixedChannel, setFixedChannel] = useState(false);
  const grouped = groupCatalogChoices(models, value);
  const choices = fixedChannel ? models : grouped;
  const selected = models.find((model) => model.id === value);
  const selectedName = selected ? getStudioModelName(selected) : "";
  const selectedChannel = selected?.channelName.trim() ?? "";
  return (
    <div className={cn("flex min-w-0 w-full items-center gap-1", className)}><Select
      disabled={disabled || models.length === 0}
      onValueChange={(next) => next && onChange(next)}
      value={value || null}
    >
      <SelectTrigger
        aria-label={ariaLabel ?? placeholder}
        className={cn("min-w-0 w-full", className)}
        size={size}
      >
        <SelectValue>
          <span className="min-w-0 flex-1 truncate">
            {selected
              ? showChannelInTrigger
                ? selectedChannel
                  ? `${selectedName} · ${selectedChannel}`
                  : selectedName
                : selectedName
              : placeholder}
          </span>
        </SelectValue>
      </SelectTrigger>
      <SelectContent align="start">
        {choices.map((model) => (
          <SelectItem key={model.id} value={model.id}>
            <span className="min-w-0 flex-1 truncate">
              {getStudioModelName(model)}
            </span>
            <span className="max-w-32 shrink-0 truncate text-xs text-muted-foreground">
              {model.channelName}
            </span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>{grouped.length < models.length ? <Button type="button" size="sm" variant="ghost" aria-pressed={fixedChannel} onClick={() => setFixedChannel(current => !current)} title={fixedChannel ? "按统一模型聚合" : "显示全部渠道以固定选择"}>{fixedChannel ? "按模型" : "指定渠道"}</Button> : null}</div>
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
