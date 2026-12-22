"use client";

import { useState } from "react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { videoOptions } from "@/components/video-options";
import { officialVideoModel } from "@/lib/providers/media/official/catalog";
import type { ProjectConfig } from "@/lib/projects/types";
import type { StudioLocale, StudioModelOption } from "../types";

export type ShotDefaults = Pick<ProjectConfig, "videoRatio" | "videoResolution">;
type Settings = { ratio?: string; resolution?: string; duration?: string };

export function useShotVideoOptions(model?: StudioModelOption, defaults?: ShotDefaults) {
  const [draft, setDraft] = useState<Settings>({});
  const definition = model && officialVideoModel(model.protocol, model.modelId);
  if (!definition) return;
  const options = videoOptions(definition, {
    ratio: draft.ratio ?? defaults?.videoRatio,
    resolution: draft.resolution ?? defaults?.videoResolution,
    duration: draft.duration,
  });
  // An unset duration follows each storyboard panel, including automatic splitting of long shots.
  const duration = draft.duration ? options.duration : undefined;
  return {
    ...options, duration,
    change: (patch: Settings) => setDraft({ ratio: options.ratio, resolution: options.resolution, duration, ...patch }),
  };
}

export function ShotVideoOptions({ options, locale, disabled }: {
  options: NonNullable<ReturnType<typeof useShotVideoOptions>>; locale: StudioLocale; disabled: boolean;
}) {
  const en = locale === "en";
  const follow = en ? "Per shot" : "按镜头";
  const fields = [
    { id: "resolution", label: en ? "Resolution" : "分辨率", values: options.resolutions },
    { id: "duration", label: en ? "Duration" : "时长", values: ["auto", ...options.durations] },
    ...(options.ratios.length ? [{ id: "ratio", label: en ? "Ratio" : "比例", values: options.ratios } as const] : []),
  ] as const;
  return (
    <div className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,6.25rem),1fr))] gap-2">
      {fields.map(({ id, label, values }) => (
        <div key={id} className="grid min-w-0 gap-1 text-xs text-muted-foreground">
          <span>{label}</span>
          <Select
            disabled={disabled || values.length === 1}
            value={options[id] ?? "auto"}
            onValueChange={value => value && options.change({ [id]: value === "auto" ? undefined : value })}
          >
            <SelectTrigger aria-label={label} className="w-full text-foreground">
              <SelectValue>{options[id] ?? follow}</SelectValue>
            </SelectTrigger>
            <SelectContent align="start">
              {values.map(value => <SelectItem key={value} value={value}>{value === "auto" ? follow : value}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
      ))}
    </div>
  );
}
