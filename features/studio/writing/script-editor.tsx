"use client";

import { Fragment, useImperativeHandle, useLayoutEffect, useRef, useState, type ComponentProps, type Ref } from "react";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import type { ScriptMarkup } from "./script-markup";

type Props = Omit<ComponentProps<"textarea">, "ref" | "value"> & {
  markup: ScriptMarkup;
  ref?: Ref<ScriptEditorHandle>;
};

export type ScriptEditorHandle = {
  jumpToScene: (index: number) => HTMLTextAreaElement | undefined;
  focus: () => void;
};

export function ScriptEditor({ markup, className, ref, ...props }: Props) {
  const input = useRef<HTMLTextAreaElement>(null);
  const mirror = useRef<HTMLDivElement>(null);
  const [composing, setComposing] = useState(false);
  const { runs, text } = markup;
  const highlighted = runs.length > 0 && !composing && !props.disabled;

  function syncScroll() {
    if (mirror.current && input.current) {
      mirror.current.scrollTop = input.current.scrollTop;
      mirror.current.scrollLeft = input.current.scrollLeft;
    }
  }
  useLayoutEffect(syncScroll, [highlighted, text]);
  useImperativeHandle(ref, () => ({
    focus: () => input.current?.focus({ preventScroll: true }),
    jumpToScene(index) {
      const field = input.current;
      const scene = markup.scenes[index];
      const line = mirror.current?.querySelectorAll<HTMLElement>('[data-tone="heading"]')[index];
      if (!field || !line || !scene) return;
      field.setSelectionRange(scene.start, scene.start);
      // Use wrapped line geometry, so the destination also works at phone widths.
      field.scrollTop = Math.max(0, line.offsetTop - parseFloat(getComputedStyle(field).paddingTop) - 6);
      syncScroll();
      return field;
    },
  }), [markup.scenes]);

  // Only the textarea participates in editing, selection, undo and accessibility.
  const typography = "absolute inset-0 size-full overflow-y-auto p-5 text-base leading-8 whitespace-pre-wrap wrap-break-word sm:p-7";
  return (
    <div className={cn("studio-script relative min-h-32 flex-1", className)}>
      <Textarea
        {...props}
        ref={input}
        value={text}
        className={cn(typography, "studio-manuscript field-sizing-fixed resize-none rounded-md md:text-base")}
        onScroll={syncScroll}
        onCompositionStart={() => setComposing(true)}
        onCompositionEnd={() => setComposing(false)}
      />
      {highlighted && (
        <div ref={mirror} aria-hidden="true" className={cn(typography, "pointer-events-none select-none border border-transparent")}>
          {runs.map(({ start, end, tone }, index) => (
            <Fragment key={start}>
              {text.slice(runs[index - 1]?.end ?? 0, start)}
              <span data-tone={tone}>{text.slice(start, end)}</span>
            </Fragment>
          ))}
          {text.slice(runs[runs.length - 1].end)}
          {text.endsWith("\n") && "\u200b"}
        </div>
      )}
    </div>
  );
}
