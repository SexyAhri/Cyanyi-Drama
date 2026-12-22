"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { cn } from "@/lib/utils";

export type ShotPanes = {
  previewOpen: boolean;
  monitor: ReactNode;
  context: ReactNode;
};

export function ShotLayout({
  previewOpen, monitor, context, children, settings, action,
}: ShotPanes & { children: ReactNode; settings: ReactNode; action: ReactNode }) {
  const scrollPane = useRef<HTMLDivElement>(null);
  useEffect(() => {
    scrollPane.current?.scrollTo({ top: 0 });
  }, [previewOpen]);

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden @min-[46rem]:grid @min-[46rem]:grid-cols-[minmax(0,1fr)_clamp(18rem,31cqw,46rem)] @min-[46rem]:grid-rows-[minmax(0,max-content)_auto_minmax(0,1fr)] @min-[46rem]:bg-[var(--canvas)]">
      {/* On phones only the content scrolls. The action has its own row at every size. */}
      <div ref={scrollPane} className="flex min-h-0 flex-col overflow-y-auto overscroll-contain @min-[46rem]:contents">
        <div className="contents min-h-0 min-w-0 border-r bg-background @min-[46rem]:row-span-full @min-[46rem]:block @min-[46rem]:overflow-y-auto @min-[46rem]:overscroll-contain">
          <div className="contents @min-[46rem]:mx-auto @min-[46rem]:block @min-[46rem]:max-w-[76rem]">
            <div className={cn(
              "studio-enter shrink-0 px-4 pt-3 @min-[46rem]:block @min-[75rem]:px-6 @min-[75rem]:pt-5 @min-[110rem]:px-9 @min-[110rem]:pt-7",
              previewOpen && "hidden",
            )}>
              {children}
            </div>
            <div className={cn(
              "studio-enter order-last shrink-0 p-4 @min-[46rem]:block @min-[75rem]:p-6 @min-[110rem]:px-9 @min-[110rem]:py-7",
              !previewOpen && "hidden",
            )}>
              {context}
            </div>
          </div>
        </div>
        <div className="contents min-h-0 min-w-0 @min-[46rem]:block @min-[46rem]:overflow-y-auto @min-[46rem]:overscroll-contain">
          <div className={cn(
            "studio-enter shrink-0 border-b p-4 @min-[46rem]:block @min-[75rem]:p-5 @min-[110rem]:p-7",
            !previewOpen && "hidden",
          )}>
            {monitor}
          </div>
          <div className={cn(
            "shrink-0 px-4 py-3 @min-[46rem]:block @min-[46rem]:pt-4 @min-[46rem]:pb-0 @min-[75rem]:px-5 @min-[75rem]:pt-5 @min-[110rem]:px-7 @min-[110rem]:pt-6",
            previewOpen && "hidden",
          )}>
            {settings}
          </div>
        </div>
      </div>
      <div className={cn(
        "min-w-0 shrink-0 border-t bg-[var(--canvas)] px-4 py-3 @min-[46rem]:col-start-2 @min-[46rem]:row-start-2 @min-[46rem]:block @min-[46rem]:border-0 @min-[75rem]:px-5 @min-[75rem]:py-4 @min-[110rem]:px-7 @min-[110rem]:py-5",
        previewOpen && "hidden",
      )}>
        {action}
      </div>
    </div>
  );
}
