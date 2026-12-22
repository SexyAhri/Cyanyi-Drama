"use client";

import { ArrowUpRight, AudioLines } from "lucide-react";
import type { ComponentProps } from "react";

import { Button } from "@/components/ui/button";
import { getStudioCopy } from "../i18n";
import { ShotAssets } from "./shot-assets";
import { shotDialogue } from "./shot-view-model";

export function ShotContext({
  onOpenAudio,
  ...assets
}: ComponentProps<typeof ShotAssets> & { onOpenAudio: () => void }) {
  const copy = getStudioCopy(assets.locale);
  const dialogue = shotDialogue(assets.panel);

  return (
    <div className="grid min-w-0 gap-5 @min-[78rem]:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] @min-[78rem]:gap-8 @min-[110rem]:gap-12">
      <section className="min-w-0">
        <Button className="-ml-2 mb-2 h-8 gap-2 px-2 font-semibold" variant="ghost" onClick={onOpenAudio}>
          <AudioLines className="text-muted-foreground" />
          {copy.shotDialogue}
          {dialogue.length > 0 && (
            <span className="text-xs font-normal tabular-nums text-muted-foreground">{dialogue.length}</span>
          )}
          <ArrowUpRight className="size-3.5 text-muted-foreground" />
        </Button>
        {dialogue.length > 0 && (
          <ul className="space-y-3 text-sm leading-6 wrap-anywhere @min-[110rem]:space-y-4 @min-[110rem]:text-[15px] @min-[110rem]:leading-7">
            {dialogue.map((line, index) => (
              <li key={index} className="grid grid-cols-[4em_minmax(0,1fr)] gap-3">
                <span className="font-medium text-muted-foreground">{line.speaker}</span>
                <span className="whitespace-pre-wrap">{line.content}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
      <ShotAssets {...assets} />
    </div>
  );
}
