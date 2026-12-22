"use client";

import { ArrowRight, Clapperboard, ImagePlus, Video } from "lucide-react";
import Link from "next/link";

import { Button, buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import type { AgentComposerMode } from "../composer";
import type { ShellCopy } from "../shell";

type PromptStarterProps = {
  copy: ShellCopy;
  mode: AgentComposerMode;
  onModeSelect: (mode: AgentComposerMode) => void;
  onPromptSelect: (prompt: string) => void;
  suggestions: string[];
};

export function PromptStarter({
  copy,
  mode,
  onModeSelect,
  onPromptSelect,
  suggestions,
}: PromptStarterProps) {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex min-h-full w-full max-w-4xl flex-col justify-center gap-7 py-6">
        <h1 className="sr-only">{copy.newChat}</h1>
        <div className="grid gap-2 sm:grid-cols-3">
          <Link
            className={cn(
              buttonVariants({ variant: "outline" }),
              "group h-auto min-h-20 items-center justify-start gap-3 rounded-lg p-3 text-left",
            )}
            href="/projects"
          >
            <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
              <Clapperboard className="size-4" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium">
                {copy.dramaStudio}
              </span>
              <span className="mt-0.5 block whitespace-normal text-xs leading-4 text-muted-foreground">
                {copy.promptStarterProjectDescription}
              </span>
            </span>
            <ArrowRight className="size-4 shrink-0 text-muted-foreground" />
          </Link>
          <StarterAction
            active={mode === "image"}
            description={copy.promptStarterImageDescription}
            icon={ImagePlus}
            label={copy.promptStarterImage}
            onClick={() => onModeSelect("image")}
          />
          <StarterAction
            active={mode === "video"}
            description={copy.promptStarterVideoDescription}
            icon={Video}
            label={copy.promptStarterVideo}
            onClick={() => onModeSelect("video")}
          />
        </div>

        <section className="grid gap-2">
          <h2 className="text-sm font-medium">{copy.promptSuggestionsLabel}</h2>
          <div className="grid gap-2 sm:grid-cols-3">
            {suggestions.map((suggestion) => (
              <Button
                className="group h-auto min-h-16 items-start justify-between gap-3 rounded-lg p-3 text-left"
                key={suggestion}
                onClick={() => onPromptSelect(suggestion)}
                type="button"
                variant="ghost"
              >
                <span className="min-w-0 whitespace-normal text-sm leading-5">
                  {suggestion}
                </span>
                <ArrowRight className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
              </Button>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}

function StarterAction({
  active,
  description,
  icon: Icon,
  label,
  onClick,
}: {
  active: boolean;
  description: string;
  icon: typeof ImagePlus;
  label: string;
  onClick: () => void;
}) {
  return (
    <Button
      aria-pressed={active}
      className={cn(
        "group h-auto min-h-20 items-center justify-start gap-3 rounded-lg p-3 text-left",
        active && "border-primary bg-accent text-primary hover:bg-accent",
      )}
      onClick={onClick}
      type="button"
      variant={active ? "secondary" : "outline"}
    >
      <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
        <Icon className="size-4" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium">{label}</span>
        <span className="mt-0.5 block whitespace-normal text-xs leading-4 text-muted-foreground">
          {description}
        </span>
      </span>
      <ArrowRight className="size-4 shrink-0 text-muted-foreground" />
    </Button>
  );
}
