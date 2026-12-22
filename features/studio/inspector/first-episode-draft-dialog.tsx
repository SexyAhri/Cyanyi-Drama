"use client";

import { Copy, Download } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { loadFirstEpisodeDraft } from "../api";
import type { StudioLocale } from "../types";

const copy = {
  "zh-CN": {
    view: "查看第一集草稿",
    title: "第一集草稿",
    loading: "正在读取草稿…",
    missing: "草稿已不可用，请刷新任务列表。",
    failed: "无法读取草稿，请检查网络后重试。",
    retry: "重新读取",
    copy: "复制全文",
    copied: "已复制第一集草稿",
    copyFailed: "无法访问剪贴板，请选中正文复制或下载 TXT。",
    download: "下载 TXT",
  },
  en: {
    view: "View episode 1 draft",
    title: "Episode 1 draft",
    loading: "Loading draft…",
    missing: "This draft is no longer available. Refresh the task list.",
    failed: "Could not load the draft. Check your connection and try again.",
    retry: "Reload draft",
    copy: "Copy all",
    copied: "Episode 1 draft copied",
    copyFailed: "Clipboard unavailable. Select the text to copy it or download the TXT file.",
    download: "Download TXT",
  },
} as const;

type Props = { locale: StudioLocale; projectId: string; runId: string; disabled: boolean };

export function FirstEpisodeDraftDialog({ disabled, ...props }: Props) {
  const text = copy[props.locale];
  return (
    <Dialog>
      <DialogTrigger render={<Button disabled={disabled} variant="outline" size="sm" className="px-2 text-xs" />}>
        {text.view}
      </DialogTrigger>
      <DialogContent className="flex max-h-[min(90dvh,54rem)] min-h-0 flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl">
        <DialogTitle className="shrink-0 border-b px-5 py-4 pr-12">{text.title}</DialogTitle>
        <DraftBody key={props.runId} {...props} />
      </DialogContent>
    </Dialog>
  );
}

function DraftBody({ projectId, runId, locale }: Omit<Props, "disabled">) {
  const text = copy[locale];
  const [draft, setDraft] = useState<string | null>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void loadFirstEpisodeDraft(projectId, runId, controller.signal)
      .then((body) => {
        if (!controller.signal.aborted) setDraft(body);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [attempt, projectId, runId]);

  if (!draft) return (
    <div className="flex flex-wrap items-center gap-3 p-5">
      <p role="status">{failed ? text.failed : draft === undefined ? text.loading : text.missing}</p>
      {failed && (
        <Button size="sm" variant="outline" onClick={() => {
          setFailed(false);
          setAttempt((value) => value + 1);
        }}>{text.retry}</Button>
      )}
    </div>
  );

  return (
    <>
      <article tabIndex={0} className="min-h-0 overflow-y-auto overscroll-contain px-5 py-4 leading-7 whitespace-pre-wrap wrap-anywhere select-text sm:px-7">
        {draft}
      </article>
      <div className="flex shrink-0 flex-wrap justify-end gap-2 border-t p-3">
        <Button variant="outline" onClick={() => downloadDraft(draft, text.title)}>
          <Download />{text.download}
        </Button>
        <Button onClick={async () => {
          try {
            await navigator.clipboard.writeText(draft);
            toast.success(text.copied);
          } catch {
            toast.error(text.copyFailed);
          }
        }}>
          <Copy />{text.copy}
        </Button>
      </div>
    </>
  );
}

function downloadDraft(draft: string, title: string) {
  const link = document.createElement("a");
  const url = URL.createObjectURL(new Blob([draft], { type: "text/plain;charset=utf-8" }));
  link.href = url;
  link.download = `${title}.txt`;
  link.click();
  URL.revokeObjectURL(url);
}
