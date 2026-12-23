"use client";

import { BookOpen, Copy, Download, LoaderCircle } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  NativeSelect,
  NativeSelectOption,
} from "@/components/ui/native-select";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type {
  StoryProgress,
  StoryProgressSection,
  StoryProgressSectionId,
} from "@/lib/workflow/story-progress";
import { loadStoryProgress } from "../api";
import { operationErrorMessage } from "../inspector/inspector-view-model";
import type { StudioLocale, WorkflowRunSummary } from "../types";

const labels = {
  "zh-CN": {
    plan: "全剧设定",
    outlines: "分集大纲",
    characters: "角色",
    locations: "场景",
    props: "道具",
    episode: "第一集正文",
    designs: "视听设计",
  },
  en: {
    plan: "Series",
    outlines: "Outlines",
    characters: "Characters",
    locations: "Locations",
    props: "Props",
    episode: "Episode 1",
    designs: "Scene prompts",
  },
} satisfies Record<StudioLocale, Record<StoryProgressSectionId, string>>;

type Loaded = {
  runId: string;
  attempt?: number;
  status?: WorkflowRunSummary["status"];
  data?: StoryProgress;
  failed: boolean;
};

export function WritingFailure({ run, locale, phase, onActivity }: {
  run: WorkflowRunSummary;
  locale: StudioLocale;
  phase?: string;
  onActivity: (id: string) => void;
}) {
  const error = run.steps.find(s => s.status === "failed")?.error ?? run.error;
  const en = locale === "en";
  const reason = operationErrorMessage(error, locale);
  return (
    <div className="flex shrink-0 items-start gap-2 border-t py-2 text-xs leading-5" role="status">
      <div className="min-w-0 flex-1">
        <p className="line-clamp-2 break-words text-destructive">
          {phase && (en ? `Last failed request: ${phase} · ` : `最近失败：${phase} · `)}
          {reason || (en ? "Generation stopped." : "生成中断。")}
        </p>
        <p className="text-muted-foreground">
          {en ? "Continue reuses matching results. New requests may cost credits." : "继续时优先复用可用内容，新请求可能消耗额度。"}
        </p>
      </div>
      <Button size="sm" variant="ghost" onClick={() => onActivity(run.id)}>
        {en ? "Task details" : "任务详情"}
      </Button>
    </div>
  );
}

// The workspace already polls active runs. Fetch the larger text only on a new
// saved phase, an attempt/status change or an explicit reload.
export function useStoryProgress(
  run: WorkflowRunSummary | undefined,
  locale: StudioLocale,
) {
  const [loaded, setLoaded] = useState<Loaded>();
  const [revision, setRevision] = useState(0);
  const runId = run?.id;
  const projectId = run?.projectId;
  const count = run?.storyPhaseCount;
  const attempt = run?.steps.find(
    (step) => step.type === "generate_story_package" || step.type === "generate_original_episode",
  )?.attempt;
  const status = run?.status;
  const available = Boolean(count || status === "failed");

  useEffect(() => {
    if (!runId || !projectId || !available) return;
    const controller = new AbortController();
    const { signal } = controller;
    void loadStoryProgress(projectId, runId, locale, signal).then(
      (data) => {
        if (!signal.aborted) setLoaded({ runId, attempt, status, data, failed: false });
      },
      () => {
        if (!signal.aborted)
          setLoaded((last) => ({
            ...(last?.runId === runId ? last : undefined),
            runId,
            failed: true,
          }));
      },
    );
    return () => controller.abort();
  }, [runId, projectId, locale, count, available, attempt, status, revision]);

  const current = available && loaded?.runId === runId ? loaded : undefined;
  return {
    sections: current?.data?.sections ?? [],
    failedPhase: current && current.attempt === attempt && current.status === status
      ? current.data?.failedPhase : undefined,
    failed: current?.failed === true || current?.data?.sections.length === 0,
    reload: () => setRevision((value) => value + 1),
  };
}

type Progress = Pick<ReturnType<typeof useStoryProgress>, "sections" | "failed" | "reload">;

export function storySectionText(section: StoryProgressSection) {
  return [
    section.label,
    ...section.items.map((item) => [item.title, item.text].filter(Boolean).join("\n")),
  ].filter(Boolean).join("\n\n");
}

function download(sections: StoryProgressSection[], locale: StudioLocale) {
  const text = sections
    .map((section) => storySectionText({ ...section, label: section.label ?? labels[locale][section.id] }))
    .join("\n\n");
  const link = document.createElement("a");
  const url = URL.createObjectURL(
    new Blob([text], { type: "text/plain;charset=utf-8" }),
  );
  link.href = url;
  link.download = locale === "en" ? "Story draft.txt" : "原创草稿.txt";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function copySection(
  section: StoryProgressSection,
  locale: StudioLocale,
) {
  try {
    await navigator.clipboard.writeText(storySectionText(section));
    toast.success(
      locale === "en" ? "Copied" : "已复制" + (section.label ?? labels[locale][section.id]),
    );
  } catch {
    toast.error(
      locale === "en"
        ? "Select the text to copy, or download the draft."
        : "请选中正文复制，或下载草稿。",
    );
  }
}

export function StorySectionText({
  section,
  locale,
}: {
  section: StoryProgressSection;
  locale: StudioLocale;
}) {
  const scroll = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(0);
  const indexLabel = locale === "en" ? "Jump to entry" : "跳转到条目";
  function jump(index: number) {
    const body = scroll.current;
    const target = body?.children.item(index);
    if (!body || !(target instanceof HTMLElement)) return;
    body.scrollTop = target.offsetTop;
    setActive(index);
  }
  return (
    <div className="@container flex h-full min-h-0 flex-col">
      <div className="flex min-h-0 flex-1 flex-col @2xl:flex-row">
        {section.items.length > 1 && (
          <>
            <nav
              aria-label={indexLabel}
              className="hidden w-52 shrink-0 overflow-y-auto border-r py-3 pr-3 @2xl:block"
            >
              {section.items.map((item, index) => (
                <button
                  key={item.id}
                  type="button"
                  className={`block w-full truncate rounded-md px-2 py-2 text-left text-sm hover:bg-muted ${
                    active === index ? "bg-muted font-medium text-foreground" : "text-muted-foreground"
                  }`}
                  title={item.title}
                  aria-current={active === index ? "location" : undefined}
                  onClick={() => jump(index)}
                >
                  {item.title}
                </button>
              ))}
            </nav>
            <div className="shrink-0 pt-2 @2xl:hidden">
              <NativeSelect
                aria-label={indexLabel}
                size="sm"
                value="jump"
                onChange={(e) => jump(Number(e.target.value))}
              >
                <NativeSelectOption value="jump" disabled>
                  {indexLabel}
                </NativeSelectOption>
                {section.items.map((item, index) => (
                  <NativeSelectOption key={item.id} value={String(index)}>
                    {item.title}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </div>
          </>
        )}
        <div
          ref={scroll}
          tabIndex={0}
          className={`relative min-h-0 min-w-0 flex-1 divide-y overflow-y-auto overscroll-contain ${section.items.length > 1 ? "@2xl:pl-5" : ""}`}
          onScroll={(event) => {
            const body = event.currentTarget;
            const below = Array.from(body.children).findIndex(
              (row) => (row as HTMLElement).offsetTop > body.scrollTop + 4,
            );
            setActive(
              below === -1 ? body.children.length - 1 : Math.max(0, below - 1),
            );
          }}
        >
          {section.items.map((item) => (
            <article
              className="space-y-2 py-4 pr-2 wrap-anywhere first:pt-3 last:min-h-full"
              key={item.id}
            >
              <h3 className="font-semibold text-foreground">{item.title}</h3>
              <div className="text-sm leading-7 whitespace-pre-wrap text-foreground/90 select-text">
                {item.text}
              </div>
            </article>
          ))}
        </div>
      </div>
    </div>
  );
}

export function StoryResults({
  progress,
  locale,
}: {
  progress: Progress;
  locale: StudioLocale;
}) {
  const { sections, failed, reload } = progress;
  const en = locale === "en";
  return (
    <div className="flex min-h-56 min-w-0 flex-1 flex-col">
      {failed && (
        <div className="flex items-center gap-2 py-2 text-sm" role="alert">
          {en ? "Could not refresh saved writing." : "未能读取最新生成内容。"}
          <Button size="sm" variant="outline" onClick={reload}>
            {en ? "Reload" : "重新读取"}
          </Button>
        </div>
      )}
      {!sections.length && !failed && (
        <div
          className="flex items-center gap-2 py-4 text-sm text-muted-foreground"
          role="status"
        >
          <LoaderCircle className="size-4 animate-spin" />
          {en ? "Loading saved writing…" : "正在读取已生成内容…"}
        </div>
      )}
      {sections.length > 0 && <StoryTabs sections={sections} locale={locale} />}
    </div>
  );
}

function StoryTabs({
  sections,
  locale,
}: StoryProgress & { locale: StudioLocale }) {
  const [selected, setSelected] = useState<StoryProgressSectionId>(
    () =>
      sections.find((section) => section.id === "episode")?.id ??
      sections.find((section) => section.id === "outlines")?.id ??
      sections[0].id,
  );
  const current =
    sections.find((section) => section.id === selected) ?? sections[0];
  const en = locale === "en";
  return (
    <Tabs
      className="min-h-0 flex-1 gap-0"
      value={current.id}
      onValueChange={(value) => setSelected(value as StoryProgressSectionId)}
    >
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-3 border-b">
        <TabsList
          aria-label={en ? "Generated material" : "已生成内容"}
          className="h-auto max-w-full flex-wrap justify-start gap-1 px-0"
          variant="line"
        >
          {sections.map((section) => (
            <TabsTrigger
              key={section.id}
              value={section.id}
              className="h-9 flex-none gap-1.5 px-2 text-xs sm:text-sm"
            >
              {section.label ?? labels[locale][section.id]}
              {section.id !== "plan" && (
                <span className="text-xs text-muted-foreground tabular-nums">
                  {section.items.length}
                  {section.id === "episode" &&
                    (en ? (section.items.length === 1 ? " scene" : " scenes") : " 场")}
                </span>
              )}
            </TabsTrigger>
          ))}
        </TabsList>
        <div className="ml-auto flex items-center gap-1 py-1">
          <Button
            size="sm"
            variant="ghost"
            onClick={() => void copySection(current, locale)}
          >
            <Copy />
            {en ? "Copy section" : "复制本栏"}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => download(sections, locale)}
          >
            <Download />
            {en ? "Download all" : "下载全部"}
          </Button>
        </div>
      </div>
      {sections.map((section) => (
        <TabsContent
          key={section.id}
          value={section.id}
          className="min-h-0 overflow-hidden"
        >
          <StorySectionText section={section} locale={locale} />
        </TabsContent>
      ))}
    </Tabs>
  );
}

export function StoryProgressDialog({
  run,
  locale,
}: {
  run: WorkflowRunSummary;
  locale: StudioLocale;
}) {
  const [open, setOpen] = useState(false);
  const progress = useStoryProgress(open ? run : undefined, locale);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={<Button size="sm" variant="outline" className="px-2 text-xs" />}
      >
        <BookOpen />
        {locale === "en" ? "View writing" : "查看已生成"}
      </DialogTrigger>
      <DialogContent className="flex h-[min(90dvh,54rem)] min-h-0 flex-col gap-2 overflow-hidden p-4 sm:max-w-4xl sm:p-6">
        <DialogTitle>
          {run.workflowType === "original-episode-generation"
            ? locale === "en" ? "Episode preview (read-only)" : "续写预览（只读）"
            : locale === "en" ? "Story draft" : "原创草稿"}
        </DialogTitle>
        <StoryResults progress={progress} locale={locale} />
      </DialogContent>
    </Dialog>
  );
}
