"use client";

import { useRef, type RefObject } from "react";
import { ListTree } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { StudioLocale } from "../types";
import type { ScriptEditorHandle } from "./script-editor";
import type { ScriptMarkup } from "./script-markup";

export function ScriptOutline({ scenes, editor, disabled, locale }: {
  scenes: ScriptMarkup["scenes"];
  editor: RefObject<ScriptEditorHandle | null>;
  disabled: boolean;
  locale: StudioLocale;
}) {
  const target = useRef<number | null>(null);
  const label = locale === "en" ? "Scene outline" : "场次导航";
  return (
    <DropdownMenu onOpenChange={open => { if (open) target.current = null; }}>
      <DropdownMenuTrigger render={
        <Button variant="ghost" size="sm" aria-label={label} title={label} disabled={disabled} className="px-2 text-xs" />
      }>
        <ListTree />
        <span className="hidden sm:inline">{label}</span>
        <span className="tabular-nums text-muted-foreground">{scenes.length}</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="max-h-[min(22rem,var(--available-height))] w-[min(20rem,calc(100vw-1.5rem))]"
        finalFocus={() => target.current === null ? true : editor.current?.jumpToScene(target.current) ?? true}
      >
        {scenes.map((scene, index) => (
          <DropdownMenuItem
            key={scene.start}
            className="min-h-9 text-[13px]"
            onClick={() => { target.current = index; }}
          >
            <span className="truncate" title={scene.title}>{scene.title}</span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
