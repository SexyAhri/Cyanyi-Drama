"use client";

import { ArrowUpRight, AudioLines } from "lucide-react";
import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { getStudioCopy } from "../i18n";
import type { StudioLocale, StudioStoryboardPanel } from "../types";
import { shotDialogue } from "./shot-view-model";

export function ShotContext({
  onOpenAudio, locale, panel, children,
}: { onOpenAudio: () => void; locale: StudioLocale; panel: StudioStoryboardPanel; children?: ReactNode }) {
  const copy = getStudioCopy(locale);
  const dialogue = shotDialogue(panel);

  return (
    <div className="@container/context grid min-w-0 gap-3">
      <section className="flex min-w-0 flex-col items-start gap-x-5 gap-y-1 @min-[34rem]/context:flex-row">
        <Button className="-ml-2 h-8 shrink-0 gap-2 px-2 font-semibold" variant="ghost" onClick={onOpenAudio}>
          <AudioLines className="text-muted-foreground" />
          {copy.shotDialogue}
          {dialogue.length > 0 && (
            <span className="text-xs font-normal tabular-nums text-muted-foreground">{dialogue.length}</span>
          )}
          <ArrowUpRight className="size-3.5 text-muted-foreground" />
        </Button>
        {dialogue.length > 0 && (
          <ul className="min-w-0 flex-1 space-y-1 py-1 text-sm leading-6 wrap-anywhere">
            {dialogue.map((line, index) => (
              <li key={index}>
                <span className="mr-3 font-medium text-muted-foreground">{line.speaker}</span>
                <span className="whitespace-pre-wrap">{line.content}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
      {children}
    </div>
  );
}
