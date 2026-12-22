"use client";

import { ChevronDown } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { getStudioCopy } from "../i18n";
import type { StudioLocale } from "../types";

export function ExpandableDescription({
  text,
  locale,
  className,
  compact = false,
}: {
  text: string;
  locale: StudioLocale;
  className?: string;
  compact?: boolean;
}) {
  const copy = getStudioCopy(locale);
  const paragraph = useRef<HTMLParagraphElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [clipped, setClipped] = useState(false);

  useEffect(() => {
    const element = paragraph.current;
    if (!element || expanded) return;
    const observer = new ResizeObserver(() => {
      // Keep the disclosure's height when the mobile task view temporarily hides this pane.
      if (element.clientWidth) setClipped(element.scrollHeight > element.clientHeight);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [expanded, text]);

  return (
    <div className={cn("w-full min-w-0", compact && "flex items-start gap-1")}>
      <p ref={paragraph} className={cn(
        "min-w-0 max-w-4xl text-sm leading-6 wrap-anywhere text-muted-foreground",
        !expanded && (compact ? "line-clamp-2 @min-[46rem]:line-clamp-4" : "line-clamp-3"),
        className,
      )}>
        {text}
      </p>
      {clipped && (
        <Button
          className={compact ? "text-muted-foreground" : "mt-1 px-0 text-xs"}
          variant={compact ? "ghost" : "link"}
          size={compact ? "icon-sm" : "sm"}
          title={compact ? expanded ? copy.collapseDescription : copy.expandDescription : undefined}
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          <span className={compact ? "sr-only" : undefined}>
            {expanded ? copy.collapseDescription : copy.expandDescription}
          </span>
          <ChevronDown className={cn("size-3.5", expanded && "rotate-180")} />
        </Button>
      )}
    </div>
  );
}
