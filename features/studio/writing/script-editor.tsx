"use client";

import { Fragment, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type Ref } from "react";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import type { VideoPromptMention } from "@/lib/media/video-prompt-mentions";
import { scriptMarkup, type ScriptMarkup } from "./script-markup";

type Props = Omit<ComponentProps<"textarea">, "ref" | "value"> & {
  markup: ScriptMarkup;
  promptLayout?: { sizing: string; typography: string };
  inputRef?: Ref<HTMLTextAreaElement>;
  ref?: Ref<ScriptEditorHandle>;
};

export type ScriptEditorHandle = {
  jumpToScene: (index: number) => HTMLTextAreaElement | undefined;
  focus: () => void;
};

function MarkedText({ markup: { text, runs } }: { markup: ScriptMarkup }) {
  if (!runs.length) return text;
  return (
    <>
      {runs.map(({ start, end, tone }, index) => (
        <Fragment key={start}>
          {text.slice(runs[index - 1]?.end ?? 0, start)}
          <span data-tone={tone}>{text.slice(start, end)}</span>
        </Fragment>
      ))}
      {text.slice(runs[runs.length - 1].end)}
    </>
  );
}

export function PromptText({ value }: { value: string }) {
  const markup = useMemo(() => scriptMarkup(value, "prompt"), [value]);
  return <span className="studio-script"><MarkedText markup={markup} /></span>;
}

export function PromptTextarea({
  value, className = "", typography = "px-3 py-2 text-sm leading-6", mentions, ...props
}: Omit<Props, "markup" | "ref" | "promptLayout"> & { value: string; typography?: string; mentions?: readonly VideoPromptMention[] }) {
  const markup = useMemo(() => scriptMarkup(value, "prompt", mentions), [value, mentions]);
  return <ScriptEditor {...props} markup={markup} promptLayout={{ sizing: className, typography: cn("wrap-anywhere", typography) }} />;
}

export function ScriptEditor({ markup, className, ref, inputRef, promptLayout, ...props }: Props) {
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
  useImperativeHandle(inputRef, () => input.current!, []);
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
  const typography = cn("overflow-y-auto whitespace-pre-wrap", promptLayout?.typography ?? "p-5 text-base leading-8 wrap-break-word sm:p-7 md:text-base");
  return (
    <div className={cn("studio-script relative min-w-0", !promptLayout && "min-h-32 flex-1", className)}>
      <Textarea
        {...props}
        ref={input}
        value={text}
        className={cn("studio-manuscript rounded-md", typography, promptLayout?.sizing ?? "absolute inset-0 size-full field-sizing-fixed resize-none")}
        onScroll={syncScroll}
        onCompositionStart={() => setComposing(true)}
        onCompositionEnd={() => setComposing(false)}
      />
      {highlighted && (
        <div ref={mirror} aria-hidden="true" className={cn(typography, "absolute inset-0 size-full pointer-events-none select-none border border-transparent")}>
          <MarkedText markup={markup} />
          {text.endsWith("\n") && "\u200b"}
        </div>
      )}
    </div>
  );
}
