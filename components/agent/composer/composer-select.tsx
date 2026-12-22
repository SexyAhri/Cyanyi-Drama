"use client";

import { Check, ChevronDown } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { useState } from "react";
import { groupCatalogChoices } from "@/lib/model-catalog/choices";

import type { AgentComposerOption } from "./types";

type ComposerSelectProps = {
  className?: string;
  label?: string;
  onValueChange: (value: string) => void;
  options: AgentComposerOption[];
  value: string;
};

export function ComposerSelect({
  className,
  label,
  onValueChange,
  options,
  value,
}: ComposerSelectProps) {
  const [showChannels, setShowChannels] = useState(false);
  const grouped = groupCatalogChoices(options, value);
  const choices = showChannels ? options : grouped;
  const selected = options.find((option) => option.id === value) ?? options[0];
  const Icon = selected?.icon;
  const isRatioSelect = options.every((option) => /^\d+:\d+$/.test(option.id));

  if (!selected) {
    return null;
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            className={cn(
              "h-8 gap-1 rounded-lg px-2 text-sm",
              className,
            )}
            type="button"
            variant="ghost"
          >
            {isRatioSelect ? (
              <RatioIcon ratio={selected.id} />
            ) : Icon ? (
              <Icon />
            ) : null}
            <span className="max-w-44 truncate" title={selected.label}>
              {selected.label}
            </span>
            <ChevronDown className="size-3.5 text-muted-foreground" />
          </Button>
        }
      />
      <DropdownMenuContent
        align="start"
        className={cn(
          isRatioSelect
            ? "w-72 p-2"
            : "w-80 max-w-[calc(100vw-1rem)]",
        )}
      >
        <DropdownMenuGroup>
          {label ? <DropdownMenuLabel>{label}</DropdownMenuLabel> : null}
          {label ? <DropdownMenuSeparator /> : null}
          {isRatioSelect ? (
            <div className="grid grid-cols-4 gap-2 p-1">
              {options.map((option) => (
                <DropdownMenuItem
                  className={cn(
                    "relative flex h-16 cursor-default flex-col items-center justify-center gap-1 rounded-xl border bg-background p-1 text-xs transition-colors focus:bg-accent focus:text-accent-foreground",
                    option.id === selected.id &&
                      "border-primary bg-accent text-primary",
                  )}
                  key={option.id}
                  onClick={() => onValueChange(option.id)}
                >
                  <RatioIcon ratio={option.id} />
                  <span>{option.label}</span>
                  {option.id === selected.id ? (
                    <Check className="absolute right-2 top-2 size-3" />
                  ) : null}
                </DropdownMenuItem>
              ))}
            </div>
          ) : (
            <DropdownMenuRadioGroup
              aria-label={label}
              onValueChange={onValueChange}
              value={selected.id}
            >
              {choices.map((option) => {
                const OptionIcon = option.icon;

                return (
                  <DropdownMenuRadioItem
                    className="data-checked:bg-accent data-checked:text-primary"
                    closeOnClick
                    key={option.id}
                    value={option.id}
                  >
                    {OptionIcon ? <OptionIcon /> : null}
                    <span className="min-w-0 truncate" title={option.label}>
                      {option.label}
                    </span>
                    {option.description && showChannels ? (
                      <span className="ml-1 truncate text-muted-foreground">
                        {option.description}
                      </span>
                    ) : null}
                  </DropdownMenuRadioItem>
                );
              })}
            </DropdownMenuRadioGroup>
          )}
          {grouped.length < options.length ? <DropdownMenuItem onClick={() => setShowChannels(current => !current)}>{showChannels ? "按模型聚合" : "指定渠道"}</DropdownMenuItem> : null}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function RatioIcon({ ratio }: { ratio: string }) {
  const [widthRatio, heightRatio] = ratio.split(":").map(Number);
  const isPortrait = heightRatio > widthRatio;
  const isLandscape = widthRatio > heightRatio;

  return (
    <span
      className={cn(
        "inline-block rounded-[3px] border border-current",
        isPortrait && "h-4 w-2.5",
        isLandscape && "h-2.5 w-4",
        !isPortrait && !isLandscape && "size-3.5",
      )}
    />
  );
}
