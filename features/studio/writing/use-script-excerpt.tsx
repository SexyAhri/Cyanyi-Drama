"use client";

import { TextQuote } from "lucide-react";
import { useState, type SyntheticEvent } from "react";
import { Button } from "@/components/ui/button";
import type { StudioLocale } from "../types";

export function useScriptExcerpt(
  value: string, source: string, locale: StudioLocale, onDiscuss?: (text: string) => void,
) {
  const [selection, setSelection] = useState<{ start: number; end: number; source: string; value: string }>();
  const current = selection?.source === source && selection.value === value
    ? value.slice(selection.start, selection.end).trim() : "";
  const en = locale === "en";
  const tooLong = current.length > 4000;

  function capture(event: SyntheticEvent<HTMLTextAreaElement>) {
    const field = event.currentTarget;
    const start = field.selectionStart;
    const end = field.selectionEnd;
    setSelection(start === end ? undefined : { start, end, source, value: field.value });
  }

  const action = current && onDiscuss ? (
    tooLong
      ? <span role="status" className="text-xs text-muted-foreground">{en ? "Select up to 4,000 characters" : "请缩短选段至 4000 字以内"}</span>
      : <Button type="button" size="sm" variant="secondary" className="h-7 gap-1.5 text-xs"
          onMouseDown={event => event.preventDefault()} onClick={() => {
            onDiscuss(current);
            setSelection(undefined);
          }}>
          <TextQuote className="size-3.5" />{en ? "Discuss selection" : "选段讨论"}
        </Button>
  ) : null;
  return { capture, action };
}
